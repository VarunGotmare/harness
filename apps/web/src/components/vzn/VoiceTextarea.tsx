import type { EnvironmentId } from "@t3tools/contracts";
import { useRef, type KeyboardEvent, type ReactNode } from "react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { TextFieldSpeechControls, useTextFieldSpeech } from "../../speech/useTextFieldSpeech";
import { Textarea, type TextareaProps } from "../ui/textarea";

type VoiceTextareaProps = Omit<TextareaProps, "value" | "onChange" | "ref" | "onSubmit"> & {
  readonly value: string;
  readonly onValueChange: (text: string) => void;
  /** Keeps a recording tied to this field; unique per field. */
  readonly ownerKey: string;
  /** Called with the final text, after any dictation in progress lands. */
  readonly onSend?: (text: string) => void;
  readonly submitKey?: "mod-enter" | "enter";
  /** Shown in the dictation row before the mic, so a composer keeps its controls on one line. */
  readonly footerStart?: ReactNode;
  /** Shown at the far end of the dictation row. */
  readonly footerEnd?: ReactNode;
  /** Sits inside the field at its end, such as a send button; pair it with `unstyled`. */
  readonly inlineEnd?: ReactNode;
};

/** A textarea with a dictation button, for every place the user describes something. */
export function VoiceTextarea(props: VoiceTextareaProps) {
  const environmentId = usePrimaryEnvironmentId();
  if (environmentId === null) {
    const {
      value,
      onValueChange,
      ownerKey: _ownerKey,
      onSend,
      submitKey,
      footerStart,
      footerEnd,
      inlineEnd,
      ...rest
    } = props;
    const textarea = (
      <Textarea
        {...rest}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (onSend && isSubmitKey(event, submitKey)) {
            event.preventDefault();
            onSend(value);
          }
        }}
      />
    );
    const field = withInlineEnd(textarea, inlineEnd);
    if (footerStart === undefined && footerEnd === undefined) return field;
    return (
      <div className="grid gap-1.5">
        {field}
        <div className="flex items-center gap-1">
          {footerStart}
          <span className="flex-1" />
          {footerEnd}
        </div>
      </div>
    );
  }
  return <SpeechTextarea {...props} environmentId={environmentId} />;
}

function isSubmitKey(event: KeyboardEvent<HTMLTextAreaElement>, key = "mod-enter") {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return false;
  return key === "enter" ? !event.shiftKey : event.metaKey || event.ctrlKey;
}

function SpeechTextarea({
  environmentId,
  value,
  onValueChange,
  ownerKey,
  onSend,
  submitKey,
  disabled,
  footerStart,
  footerEnd,
  inlineEnd,
  ...rest
}: VoiceTextareaProps & { readonly environmentId: EnvironmentId }) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const speech = useTextFieldSpeech({
    environmentId,
    ownerKey: `vzn:${ownerKey}`,
    text: value,
    textareaRef,
    onTextChange: onValueChange,
    disabled,
    offerSetup: true,
  });
  return (
    <div className="grid gap-1.5">
      {withInlineEnd(
        <Textarea
          {...rest}
          ref={textareaRef}
          disabled={disabled}
          readOnly={speech.freezesEditor}
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={(event) => {
            if (!onSend || !isSubmitKey(event, submitKey)) return;
            event.preventDefault();
            if (!event.repeat) speech.submitAfterDictation(onSend);
          }}
        />,
        inlineEnd,
      )}
      {footerStart === undefined && footerEnd === undefined ? (
        <div className="flex flex-wrap items-center justify-end gap-2 empty:hidden">
          <TextFieldSpeechControls speech={speech} disabled={disabled ?? false} />
        </div>
      ) : (
        <div className="flex items-center gap-1">
          {footerStart}
          <TextFieldSpeechControls speech={speech} disabled={disabled ?? false} />
          <span className="flex-1" />
          {footerEnd}
        </div>
      )}
    </div>
  );
}

function withInlineEnd(field: ReactNode, inlineEnd: ReactNode) {
  if (inlineEnd === undefined) return field;
  return (
    <div className="flex items-end gap-1 rounded-xl border bg-card py-2 ps-3 pe-2 focus-within:border-ring">
      <div className="min-w-0 flex-1">{field}</div>
      {inlineEnd}
    </div>
  );
}
