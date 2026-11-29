export const PHONE_COUNTRIES = [
  { iso: "KW", flag: "🇰🇼", dialCode: "965", length: 8 },
  { iso: "IN", flag: "🇮🇳", dialCode: "91", length: 10 },
  { iso: "PH", flag: "🇵🇭", dialCode: "63", length: 10 },
  { iso: "PK", flag: "🇵🇰", dialCode: "92", length: 10 },
  { iso: "EG", flag: "🇪🇬", dialCode: "20", length: 10 },
  { iso: "BD", flag: "🇧🇩", dialCode: "880", length: 10 },
  { iso: "LK", flag: "🇱🇰", dialCode: "94", length: 9 },
  { iso: "NP", flag: "🇳🇵", dialCode: "977", length: 10 },
  { iso: "SA", flag: "🇸🇦", dialCode: "966", length: 9 },
  { iso: "AE", flag: "🇦🇪", dialCode: "971", length: 9 },
  { iso: "BH", flag: "🇧🇭", dialCode: "973", length: 8 },
  { iso: "QA", flag: "🇶🇦", dialCode: "974", length: 8 },
  { iso: "OM", flag: "🇴🇲", dialCode: "968", length: 8 },
  { iso: "JO", flag: "🇯🇴", dialCode: "962", length: 9 },
  { iso: "LB", flag: "🇱🇧", dialCode: "961", length: 8 },
  { iso: "SY", flag: "🇸🇾", dialCode: "963", length: 9 }
];

export const DEFAULT_PHONE_COUNTRY = PHONE_COUNTRIES[0];
const countriesByLongestCode = [...PHONE_COUNTRIES].sort((a, b) => b.dialCode.length - a.dialCode.length);

export function countryByDialCode(dialCode) {
  return PHONE_COUNTRIES.find(country => country.dialCode === String(dialCode)) || DEFAULT_PHONE_COUNTRY;
}

export function splitInternationalPhone(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  const country = countriesByLongestCode.find(candidate =>
    digits.startsWith(candidate.dialCode) &&
    digits.length === candidate.dialCode.length + candidate.length
  );
  return country
    ? { country, dialCode: country.dialCode, nationalNumber: digits.slice(country.dialCode.length), number: digits }
    : null;
}

export function normalizeInternationalPhone(value) {
  const raw = String(value ?? "").trim();
  let digits = raw.replace(/\D/g, "");
  if (/^00/.test(raw)) digits = digits.slice(2);
  return splitInternationalPhone(digits)?.number || null;
}

export function normalizePhoneInput(value, selectedDialCode = DEFAULT_PHONE_COUNTRY.dialCode) {
  const raw = String(value ?? "").trim();
  let digits = raw.replace(/\D/g, "");
  let country = countryByDialCode(selectedDialCode);
  const hasInternationalPrefix = raw.startsWith("+") || /^00/.test(raw);

  if (/^00/.test(raw)) digits = digits.slice(2);

  if (hasInternationalPrefix) {
    const matched = countriesByLongestCode.find(candidate =>
      digits.startsWith(candidate.dialCode) && digits.length > candidate.dialCode.length
    );
    if (matched) {
      country = matched;
      digits = digits.slice(matched.dialCode.length);
    }
  } else {
    const pastedFullNumber = countriesByLongestCode.find(candidate =>
      digits.startsWith(candidate.dialCode) &&
      (
        digits.length === candidate.dialCode.length + candidate.length ||
        (digits.length === candidate.dialCode.length + candidate.length + 1 &&
          digits[candidate.dialCode.length] === "0")
      )
    );
    if (pastedFullNumber) {
      country = pastedFullNumber;
      digits = digits.slice(pastedFullNumber.dialCode.length);
    } else if (digits.startsWith(country.dialCode) && digits.length > country.length) {
      digits = digits.slice(country.dialCode.length);
    }
  }

  if (digits.startsWith("0")) digits = digits.slice(1);
  return { country, dialCode: country.dialCode, nationalNumber: digits.replace(/\D/g, "") };
}

export function composeInternationalPhone(dialCode, nationalNumber) {
  return `${String(dialCode ?? "").replace(/\D/g, "")}${String(nationalNumber ?? "").replace(/\D/g, "")}`;
}

export function isValidInternationalPhone(value) {
  return Boolean(splitInternationalPhone(value));
}

export function formatInternationalPhone(value) {
  const parsed = splitInternationalPhone(value);
  return parsed ? `+${parsed.dialCode} ${parsed.nationalNumber}` : `+${String(value ?? "").replace(/\D/g, "")}`;
}

export function whatsappDestination(value, defaultDialCode = DEFAULT_PHONE_COUNTRY.dialCode) {
  const digits = String(value ?? "").replace(/\D/g, "");
  const normalized = normalizeInternationalPhone(value);
  if (normalized) return normalized;
  const country = countryByDialCode(defaultDialCode);
  return digits.length === country.length ? `${country.dialCode}${digits}` : digits;
}

export function initializePhoneControl(container, { dialCode = DEFAULT_PHONE_COUNTRY.dialCode, number = "" } = {}) {
  const countrySelect = container?.querySelector("[data-phone-country]");
  const numberInput = container?.querySelector("[data-phone-number]");
  if (!countrySelect || !numberInput) return;

  countrySelect.innerHTML = PHONE_COUNTRIES.map(country =>
    `<option value="${country.dialCode}">${country.flag} +${country.dialCode}</option>`
  ).join("");

  const applyCountry = (trim = false) => {
    const country = countryByDialCode(countrySelect.value);
    numberInput.maxLength = country.length;
    numberInput.pattern = `[0-9]{${country.length}}`;
    if (trim) numberInput.value = numberInput.value.replace(/\D/g, "").replace(/^0/, "").slice(0, country.length);
  };

  const initial = normalizePhoneInput(number || numberInput.value, dialCode);
  for (const option of countrySelect.options) option.defaultSelected = option.value === initial.dialCode;
  countrySelect.value = initial.dialCode;
  numberInput.defaultValue = initial.nationalNumber;
  numberInput.value = initial.nationalNumber;
  applyCountry();

  numberInput.addEventListener("input", () => {
    const normalized = normalizePhoneInput(numberInput.value, countrySelect.value);
    countrySelect.value = normalized.dialCode;
    numberInput.value = normalized.nationalNumber;
    applyCountry();
  });
  countrySelect.addEventListener("change", () => applyCountry(true));
  container.closest("form")?.addEventListener("reset", () => {
    // Native reset restores default values synchronously. A deferred clear would
    // overwrite contact details populated immediately afterward by the edit form.
    const defaultCode = [...countrySelect.options].find(option => option.defaultSelected)?.value;
    const country = countryByDialCode(defaultCode);
    numberInput.maxLength = country.length;
    numberInput.pattern = `[0-9]{${country.length}}`;
  });
}
