import { mdiArrowTopRight, mdiClose, mdiFileDocumentOutline, mdiFolderMultipleOutline,
  mdiFormatListBulleted, mdiLightbulbOutline, mdiMagnify, mdiPaperclip, mdiTimelineOutline } from "@mdi/js";
import { Icon } from "@mdi/react";
import { useLayoutEffect, type RefObject } from "react";
import type { ChatMessage } from "../api/client";
import { translate, type Language } from "../i18n";

export function matchesInConversation(messages: ChatMessage[], search: string) {
  const query = search.trim().toLocaleLowerCase();
  if (!query) return messages;
  // Keep the other side of a matching turn even for interleaved replies.
  const turns = new Set<number>();
  for (const message of messages) {
    const fields = [message.content, message.author_name, message.error,
      message.action?.case_name, message.action?.case_number,
      ...(message.attachments ?? []).map((file) => file.file_name)];
    if (fields.some((field) => field?.toLocaleLowerCase().includes(query))) {
      turns.add(message.reply_to ?? message.id);
    }
  }
  return messages.filter((message) => turns.has(message.reply_to ?? message.id));
}

type SuggestionProps = {
  lang: Language;
  focused: boolean;
  onInsert: (text: string) => void;
};

export function ChatSuggestions({ lang, focused, onInsert }: SuggestionProps) {
  const prompts = focused ? [
    [mdiFileDocumentOutline, "quickSummary", "promptSummary"],
    [mdiTimelineOutline, "quickTimeline", "promptTimeline"],
    [mdiMagnify, "quickGaps", "promptGaps"],
  ] as const : [
    [mdiFormatListBulleted, "quickOverview", "promptOverview"],
    [mdiMagnify, "quickRelated", "promptRelated"],
    [mdiFileDocumentOutline, "quickCreate", "promptCreate"],
  ] as const;
  return <div className="chat-prompts" role="group" aria-label={translate(lang, "showPrompts")}>
    {prompts.map(([icon, label, prompt]) => (
      <button type="button" key={label} onClick={() => onInsert(translate(lang, prompt) + (prompt === "promptCreate" ? "\n" : ""))}>
        <Icon path={icon} size={0.84} />
        <span>{translate(lang, label)}</span>
        <Icon path={mdiArrowTopRight} size={0.74} />
      </button>
    ))}
  </div>;
}

export type ChatDraft = { text: string; files: File[] };
export type ComposerTool = "cases" | "suggestions" | null;

type ChatInputProps = {
  lang: Language;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  draft: ChatDraft;
  onChange: (draft: ChatDraft) => void;
  tool: ComposerTool;
  onTool: (tool: ComposerTool) => void;
  hasHistory: boolean;
  sending: boolean;
  disabled: boolean;
  onSend: () => void;
};

export function ChatInput({ lang, inputRef, draft, onChange, tool, onTool, hasHistory, sending, disabled, onSend }: ChatInputProps) {
  const t = (key: Parameters<typeof translate>[1]) => translate(lang, key);
  const { text, files } = draft;
  useLayoutEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
  }, [inputRef, text]);
  const ready = !disabled && !sending && Boolean(text.trim() || files.length);
  return (
    <form className="composer" onSubmit={(event) => { event.preventDefault(); if (ready) onSend(); }}>
      <div className="composer-tools">
        <button type="button" aria-expanded={tool === "cases"} onClick={() => onTool(tool === "cases" ? null : "cases")}>
          <Icon path={mdiFolderMultipleOutline} size={0.78} />{t("chooseCases")}
        </button>
        {hasHistory && <button type="button" aria-expanded={tool === "suggestions"}
          onClick={() => onTool(tool === "suggestions" ? null : "suggestions")}>
          <Icon path={mdiLightbulbOutline} size={0.78} />{t("showPrompts")}
        </button>}
      </div>
      {!!files.length && <div className="composer-files">
        {files.map((file, index) => <div className="draft-file" key={index}>
          <span title={file.name} dir="auto">{file.name}</span>
          <button type="button" aria-label={t("removeFile") + " " + file.name} disabled={sending}
            onClick={() => onChange({ text, files: files.filter((_, i) => i !== index) })}>
            <Icon path={mdiClose} size={0.68} />
          </button>
        </div>)}
      </div>}
      <div className="composer-row">
        <label className="icon-button attach-button" title={t("upload")}>
          <Icon path={mdiPaperclip} size={0.92} />
          <input className="sr-only" type="file" multiple disabled={sending} aria-label={t("upload")} onChange={(event) => {
            const added = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (added.length) onChange({ text, files: [...files, ...added] });
          }} />
        </label>
        <textarea ref={inputRef} value={text} rows={1} dir="auto" aria-label={t("writeMessage")}
          onChange={(event) => onChange({ text: event.target.value, files })}
          placeholder={t("writeMessage")} onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (ready) onSend();
            }
          }} />
        <button className="button button-primary send-button" type="submit" disabled={!ready}>
          {sending ? <span className="spinner" role="status" aria-label={t("sendingChat")} /> : t("send")}
        </button>
      </div>
    </form>
  );
}
