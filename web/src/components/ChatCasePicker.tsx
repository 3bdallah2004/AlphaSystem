import { mdiClose, mdiMagnify } from "@mdi/js";
import { Icon } from "@mdi/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import { translate, type Language } from "../i18n";
import "../styles/chat-case-picker.css";

type ChatCasePickerProps = {
  lang: Language;
  openCaseId: number | null;
  onInsert: (text: string) => void;
  onClose: () => void;
};

// The assistant receives the open case separately and resolves up to three references.
const maxReferences = 3;

function casePrompt(lang: Language, ids: number[]) {
  const refs = ids.map((id) => `#${id}`);
  if (refs.length === 1) return lang === "ar" ? `بخصوص القضية ${refs[0]}، ` : `Regarding ${refs[0]}, `;
  const list = new Intl.ListFormat(lang, { type: "conjunction" }).format(refs);
  return lang === "ar"
    ? `قارن بين ${list} من حيث الوقائع والتواريخ والمواقع. ما أوجه التشابه والاختلاف؟`
    : `Compare ${list} by facts, dates and locations. What are the similarities and differences?`;
}

function searchText(value: string) {
  return value.toLowerCase().replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660));
}

export function ChatCasePicker({ lang, openCaseId, onInsert, onClose }: ChatCasePickerProps) {
  const ar = lang === "ar";
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<number[]>([]);
  const cases = useQuery({
    queryKey: ["cases", "", lang],
    queryFn: () => api.cases(new URLSearchParams(), lang),
  });
  const available = (cases.data?.cases ?? []).filter((item) => item.id !== openCaseId);
  const query = searchText(search.trim());
  const matches = available.filter((item) =>
    searchText(`${item.case_number ?? ""} #${item.id} ${item.case_name ?? ""}`).includes(query),
  );
  const selected = selection.filter((id) => available.some((item) => item.id === id));
  const compare = openCaseId !== null || selected.length > 1;
  const label = ar ? "ابحث برقم القضية أو عنوانها" : "Search by case number or title";
  const close = ar ? "أغلق قائمة القضايا" : "Close case picker";
  const insert = () => {
    if (!selected.length) return;
    const ids = openCaseId === null ? selected : [openCaseId, ...selected];
    onInsert(casePrompt(lang, ids));
  };

  return (
    <section className="chat-case-picker" aria-label={ar ? "اختر القضايا" : "Choose cases"}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}>
      <div className="chat-picker-tools">
        <label>
          <Icon path={mdiMagnify} size={0.8} aria-hidden="true" />
          <input autoFocus type="search" aria-label={label} placeholder={label} value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }} />
        </label>
        <button type="button" className="icon-button" aria-label={close} title={close} onClick={onClose}>
          <Icon path={mdiClose} size={0.8} aria-hidden="true" />
        </button>
      </div>
      <div className="chat-picker-results">
        {cases.isPending ? <p role="status">{translate(lang, "loading")}</p> :
          cases.isError ? (
            <p role="alert">
              {ar ? "تعذر تحميل القضايا." : "Could not load cases."}
              <button type="button" className="text-button" onClick={() => void cases.refetch()}>
                {translate(lang, "retry")}
              </button>
            </p>
          ) : !available.length ? (
            <p role="status">{openCaseId === null
              ? (ar ? "سجل القضايا فارغ." : "The case register is empty.")
              : (ar ? "لا توجد قضايا أخرى للمقارنة." : "There are no other cases to compare.")}</p>
          ) : !matches.length ? (
            <p role="status">{ar ? "لم نجد قضية مطابقة." : "No matching cases."}</p>
          ) : matches.map((item) => {
            const checked = selected.includes(item.id);
            return (
              <label key={item.id}>
                <input type="checkbox" checked={checked} disabled={!checked && selected.length >= maxReferences}
                  onChange={() => setSelection(checked ? selected.filter((id) => id !== item.id) : [...selected, item.id])} />
                <bdi dir="ltr">{item.case_number || `#${item.id}`}</bdi>
                <span dir="auto">{item.case_name || translate(lang, "untitled")}</span>
              </label>
            );
          })}
      </div>
      {available.length > 0 && !cases.isError && (
        <div className="chat-picker-footer">
          <span role="status">{ar ? `المحدد ${selected.length} من ${maxReferences}` : `${selected.length} of ${maxReferences} selected`}</span>
          <button type="button" className="button button-secondary button-small" disabled={!selected.length} onClick={insert}>
            {compare ? (ar ? "قارن القضايا" : "Compare cases") : (ar ? "أدرج المرجع" : "Insert reference")}
          </button>
        </div>
      )}
    </section>
  );
}
