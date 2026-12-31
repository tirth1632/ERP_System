type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function value(field: Field) {
  return field instanceof HTMLInputElement && ["radio", "checkbox"].includes(field.type)
    ? String(field.checked) : field.value;
}

const drafts = new Map<Field, string>();
function hasEdits() {
  for (const [field, original] of drafts) {
    if (!field.isConnected) drafts.delete(field);
    else if (value(field) !== original) return true;
  }
  return !!document.querySelector('[data-unsaved="true"]');
}

// Other tabs share the login. Ask them for a boolean, never transmit form values.
const channelName = (company: string) => "joyous-edits-" + company;
export async function confirmSwitch(company: string) {
  let dirty = hasEdits();
  if (!dirty && typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(channelName(company));
    channel.onmessage = event => { if (event.data === "dirty") dirty = true; };
    channel.postMessage("check");
    await new Promise(resolve => setTimeout(resolve, 120));
    channel.close();
  }
  return !(dirty || hasEdits()) || window.confirm("You have unsaved changes. Switch company in all tabs and discard them?");
}

export function watchEdits(company: string) {
  const initial = new WeakMap<Field, string>();
  let submitted: HTMLFormElement | null = null;
  function observe(event: Event) {
    const field = event.target;
    if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)
        || !field.form || field.form.hasAttribute("data-managed-draft")
        || ["search","hidden","button","submit","reset"].includes(field.type)) return;
    if (event.type === "input" || event.type === "change") {
      const original = initial.get(field);
      if (original !== undefined) drafts.set(field, original);
    } else if (!drafts.has(field)) initial.set(field, value(field));
  }
  function submit(event: Event) {
    if (!(event.target instanceof HTMLFormElement)) return;
    submitted = event.target;
    queueMicrotask(() => { submitted = null; });
  }
  const events = ["pointerdown","focusin","keydown","beforeinput","input","change"];
  events.forEach(name => document.addEventListener(name, observe, true));
  document.addEventListener("submit", submit, true);
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(channelName(company));
  if (channel) channel.onmessage = e => {
    if (e.data === "check" && hasEdits()) channel.postMessage("dirty");
  };
  return {
    // Match the save to the form that started it. Failed requests keep the draft.
    onSave() {
      if (!submitted) return;
      const fields = [...drafts.keys()].filter(f => f.form === submitted).map(f => [f,value(f)] as const);
      return () => {
        for (const [field,saved] of fields) {
          initial.set(field,saved);
          if (value(field) === saved) drafts.delete(field);
          else drafts.set(field,saved);
        }
      };
    },
    dispose() {
      events.forEach(name => document.removeEventListener(name, observe, true));
      document.removeEventListener("submit", submit, true);
      channel?.close();
      drafts.clear();
    },
  };
}
