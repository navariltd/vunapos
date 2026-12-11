import { useEffect, useRef, useState } from "react";
import { Button } from "../../../components/ui/Button";
import { kraPin } from "../kraPin";

export function WalkInPinPrompt({ onChoose, onBack }: {
  onChoose: (pin: string) => void; onBack: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby="walkin-pin-title" onCancel={onBack}
    className="m-auto w-[min(28rem,95vw)] rounded-xl border border-outline-variant bg-surface p-6 text-on-surface shadow-xl backdrop:bg-black/50">
    <form onSubmit={event => {
      event.preventDefault();
      if (value.trim() === "N") { onChoose(""); return; }
      const pin = kraPin(value);
      if (pin) onChoose(pin); else setInvalid(true);
    }}>
      <h2 id="walkin-pin-title" className="text-lg font-semibold">KRA PIN for this receipt?</h2>
      <label className="mt-4 block text-sm">Scan or enter the customer's KRA PIN
        <input autoFocus autoComplete="off" spellCheck={false} value={value} aria-invalid={invalid}
          onChange={event => {setValue(event.target.value.toUpperCase()); setInvalid(false);}}
          className="mt-2 h-touch w-full rounded-md border border-outline-variant bg-surface px-3" />
      </label>
      {invalid && <p role="alert" className="mt-1 text-sm text-error">Use a letter, nine digits and a final letter.</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" title="Type N and press Enter" onClick={() => onChoose("")}>No</Button>
        <Button type="submit">Yes</Button>
      </div>
    </form>
  </dialog>;
}
