"use client";

import { useId, useState, type FormEvent } from "react";

export function AddChannel({
  onAdd,
}: {
  /** Resolves to an error message, or null when it worked. */
  onAdd: (input: string) => Promise<string | null>;
}) {
  const id = useId();
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    if (!input.trim()) {
      setError("Enter a channel handle or link.");
      return;
    }
    setPending(true);
    setError(null);
    const message = await onAdd(input.trim());
    if (message) setError(message);
    else setInput("");
    setPending(false);
  };

  return (
    <form className="add" onSubmit={submit} noValidate>
      <label htmlFor={id}>Add a channel</label>
      <div className="add-row">
        <input
          id={id}
          className="field"
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="@handle or channel link"
          value={input}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => {
            setInput(e.target.value);
            setError(null);
          }}
        />
        <button type="submit" className="button button-primary" disabled={pending}>
          {pending ? "Adding" : "Add"}
        </button>
      </div>
      {error && <p id={`${id}-error`} className="error-text" role="alert">{error}</p>}
    </form>
  );
}
