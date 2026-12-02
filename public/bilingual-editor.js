import { bilingualVersions, textLanguage } from "./bilingual-text.js?v=manual-bilingual-2";

export function createBilingualEditor({ form, getLanguage }) {
  let values = {}, expanded = { title: false, note: false };
  const controls = [];
  for (const [prefix, inputs] of [
    ["title", [form.elements.job_other, document.getElementById("workerOtherInput")]],
    ["note", [form.elements.description, document.getElementById("workerNoteInput")]]
  ]) for (const input of inputs) {
    const label = input.closest("label"), wrapper = document.createElement("div");
    wrapper.className = "bilingual-field";
    label.before(wrapper); wrapper.append(label);
    wrapper.hidden = label.hidden;
    new MutationObserver(() => { wrapper.hidden = label.hidden; }).observe(label, { attributes: true, attributeFilter: ["hidden"] });
    const button = document.createElement("button");
    button.type = "button"; button.className = "text-button bilingual-add";
    button.dataset.bilingualAdd = prefix;
    const secondaryLabel = document.createElement("label"), caption = document.createElement("span");
    const secondary = document.createElement(prefix === "note" ? "textarea" : "input");
    secondary.maxLength = prefix === "title" ? 40 : 800;
    secondary.id = `${input.id || input.name}-translation`;
    secondary.dataset.bilingualInput = prefix;
    secondaryLabel.append(caption, secondary); wrapper.append(button, secondaryLabel);
    button.setAttribute("aria-controls", secondary.id);
    const control = { prefix, input, label, wrapper, button, secondaryLabel, secondary, caption };
    controls.push(control);
    input.addEventListener("input", () => {
      if (expanded[prefix]) values[`${prefix}_${getLanguage()}`] = input.value;
      else {
        values[`${prefix}_en`] = null; values[`${prefix}_ar`] = null;
        values[`${prefix}_${textLanguage(input.value)}`] = input.value;
      }
      for (const other of controls.filter(other => other.prefix === prefix && other !== control)) other.input.value = input.value;
    });
    secondary.addEventListener("input", () => {
      values[`${prefix}_${getLanguage() === "ar" ? "en" : "ar"}`] = secondary.value;
      for (const other of controls.filter(other => other.prefix === prefix)) other.secondary.value = secondary.value;
    });
    button.addEventListener("click", event => {
      event.preventDefault();
      capture(prefix); expanded[prefix] = true; render(); secondary.focus();
    });
  }
  function capture(prefix) {
    if (expanded[prefix]) return;
    const source = prefix === "title" ? form.elements.job_other : form.elements.description;
    values[`${prefix}_en`] = null; values[`${prefix}_ar`] = null;
    if (source.value.trim()) values[`${prefix}_${textLanguage(source.value)}`] = source.value.trim();
  }
  function render() {
    const language = getLanguage(), other = language === "ar" ? "en" : "ar";
    for (const control of controls) {
      const { prefix, input, label, wrapper, button, secondaryLabel, secondary, caption } = control;
      wrapper.hidden = label.hidden;
      button.hidden = expanded[prefix];
      button.textContent = language === "ar" ? "+ أضف النسخة الإنجليزية" : "+ Add Arabic version";
      button.setAttribute("aria-expanded", String(expanded[prefix]));
      secondaryLabel.hidden = !expanded[prefix];
      caption.textContent = other === "ar" ? "النسخة العربية (اختياري)" : "English version (optional)";
      secondary.lang = other; secondary.dir = other === "ar" ? "rtl" : "ltr";
      secondary.value = values[`${prefix}_${other}`] || "";
      input.dir = expanded[prefix] ? (language === "ar" ? "rtl" : "ltr") : "auto";
      if (expanded[prefix]) input.value = values[`${prefix}_${language}`] || "";
    }
  }
  form.addEventListener("reset", () => { values = {}; expanded = { title: false, note: false }; });
  return {
    render,
    load(ad) {
      values = bilingualVersions(ad);
      if (!ad.job_title_custom && ad.category !== "other") { values.title_en = null; values.title_ar = null; }
      expanded = { title: Boolean(values.title_en && values.title_ar), note: Boolean(values.note_en && values.note_ar) };
      for (const control of controls) {
        const language = getLanguage(), prefix = control.prefix;
        control.input.value = values[`${prefix}_${language}`] || values[`${prefix}_${language === "ar" ? "en" : "ar"}`] || "";
      }
      render();
    },
    collect(custom) {
      capture("title"); capture("note");
      return { ...values, ...(!custom ? { title_en: null, title_ar: null } : {}) };
    },
    original(prefix) {
      const source = prefix === "title" ? form.elements.job_other : form.elements.description;
      return source.value.trim() || values[`${prefix}_en`] || values[`${prefix}_ar`] || "";
    },
    target(field, worker) {
      const [prefix, language] = field.split("_");
      const control = controls.find(control => control.prefix === prefix && (control.input.id.startsWith("worker") === worker));
      if (!control) return null;
      if (!expanded[prefix]) {
        capture(prefix);
        if (!control.input.value || language === textLanguage(control.input.value)) return control.input;
        expanded[prefix] = true; render();
      }
      return language === getLanguage() ? control.input : control.secondary;
    }
  };
}
