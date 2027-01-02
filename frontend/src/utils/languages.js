export const LANGUAGES = [
  "Hindi",
  "English",
  "Punjabi",
  "Bhojpuri",
  "Urdu",
  "Tamil",
  "Telugu",
  "Kannada",
  "Malayalam",
  "Marathi",
  "Gujarati",
  "Bengali",
  "Odia",
  "Assamese",
  "Haryanvi",
  "Rajasthani",
  "Nagpuri",
  "Maithili",
  "Sanskrit",
  "Gondi",
  "Nepali",
];

export function toggleLanguage(list, language) {
  const current = Array.isArray(list) ? list : [];
  return current.includes(language)
    ? current.filter((item) => item !== language)
    : [...current, language];
}
