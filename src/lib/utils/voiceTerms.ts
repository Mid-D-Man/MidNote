// What a person agrees to before MidNote downloads the built-in voice. Supertonic 3 is under the BigScience Open RAIL-M
// licence, which requires whoever passes the model on to make its use restrictions (Attachment A) binding on the people
// who use it. They are copied here word for word; do not reword them.

export const VOICE_TERMS_VERSION = 1;

export const VOICE_RESTRICTIONS: readonly string[] = [
  "In any way that violates any applicable national, federal, state, local or international law or regulation;",
  "For the purpose of exploiting, harming or attempting to exploit or harm minors in any way;",
  "To generate or disseminate verifiably false information and/or content with the purpose of harming others;",
  "To generate or disseminate personal identifiable information that can be used to harm an individual;",
  "To generate or disseminate information and/or content (e.g. images, code, posts, articles), and place the information and/or content in any context (e.g. bot generating tweets) without expressly and intelligibly disclaiming that the information and/or content is machine generated;",
  "To defame, disparage or otherwise harass others;",
  "To impersonate or attempt to impersonate (e.g. deepfakes) others without their consent;",
  "For fully automated decision making that adversely impacts an individual’s legal rights or otherwise creates or modifies a binding, enforceable obligation;",
  "For any use intended to or which has the effect of discriminating against or harming individuals or groups based on online or offline social behavior or known or predicted personal or personality characteristics;",
  "To exploit any of the vulnerabilities of a specific group of persons based on their age, social, physical or mental characteristics, in order to materially distort the behavior of a person pertaining to that group in a manner that causes or is likely to cause that person or another person physical or psychological harm;",
  "For any use intended to or which has the effect of discriminating against individuals or groups based on legally protected characteristics or categories;",
  "To provide medical advice and medical results interpretation;",
  "To generate or disseminate information for the purpose to be used for administration of justice, law enforcement, immigration or asylum processes, such as predicting an individual will commit fraud/crime commitment (e.g. by text profiling, drawing causal relationships between assertions made in documents, indiscriminate and arbitrarily-targeted use).",
];

const KEY = "midnote:voice-terms";

export function voiceTermsAccepted(): boolean {
  return typeof localStorage !== "undefined" && localStorage.getItem(KEY) === String(VOICE_TERMS_VERSION);
}

export function acceptVoiceTerms(): void {
  if (typeof localStorage !== "undefined") localStorage.setItem(KEY, String(VOICE_TERMS_VERSION));
}
