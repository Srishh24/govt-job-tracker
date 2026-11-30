// Decides whether a job is for engineers, and which branches. Used by js/app.js.
(function (root) {
  "use strict";

  // B.E / M.E are matched case-sensitively so the word "be" doesn't count.
  const DEGREE_CS = /\bB\.?\s?E\.?\b(?!d)|\bM\.?\s?E\.?\b(?!d)|\bB\.?\s?Tech\b|\bM\.?\s?Tech\b/;
  const ENGG = new RegExp([
    "b\\.?\\s?tech", "m\\.?\\s?tech", "engineer(?:ing|s)?", "\\bengg\\b", "b\\.?\\s?sc\\.?\\s?\\(?engg",
    "diploma in (?:civil|mech|elect|comput|chemi|engineering|automobile|instrument)",
    "junior engineer", "assistant engineer", "sub[- ]engineer", "executive engineer",
    "\\bje\\b", "\\baee\\b", "gate (?:score|20\\d\\d)", "draughtsman", "draftsman", "polytechnic",
  ].join("|"), "i");
  // Words that contain "engineer" but are not engineering jobs.
  const NOT_ENGG = /social engineering|engineering college (?:admission|counselling)|reverse engineering course/i;

  const BRANCHES = [
    ["Civil", /\bcivil\b(?!\s*(?:court|judge|judicial|services?|defence|surgeon|hospital|police|supplies|aviation|society|registration|list))|structural|construction|surveyor|highway|\bpwd\b|water resources|irrigation/i],
    ["Mechanical", /mechanical|\bmech\b|production engineering|automobile|marine engineer|mechatronics|thermal|industrial engineering/i],
    ["Electrical", /electrical|\beee\b|power (?:systems|engineering)|lineman|electrician/i],
    ["Electronics", /electronics|\bece\b|\bete\b|communication engineering|telecom|instrumentation|\beie\b|avionics/i],
    ["Computer / IT", /computer science|\bcse\b|computer engineering|information technology|\bmca\b|software|data scien|cyber|programmer|system analyst|\bIT\b|artificial intelligence|\bAI\/ML\b/],
    ["Chemical", /chemical engineer|chemical technology|petroleum|petrochemical|\bchemical\b/i],
  ];
  const BRANCH_NAMES = BRANCHES.map((b) => b[0]);

  // Jobs any graduate can apply for (engineers included), e.g. SSC CGL, bank PO.
  const ANY_GRAD = /any (?:graduate|degree|discipline|stream)|graduat\w* in any|degree in any|bachelor'?s degree(?: in any| from a recogni[sz]ed)|any bachelor/i;

  // Returns { engg: bool, branches: [..], anyGrad: bool }
  // Employer names like "College of Engineering" say nothing about the post.
  const ORG_NAMES = /(?:university )?college of engineering|engineering college|institute of (?:engineering|technology)|engineering (?:university|institute|research institute)|\b(?:iit|nit|iiit)s?\b|engineers india|engineering projects|\b[A-Z]{2,}\s+Engineering\s+(?:Ltd|Limited)\b/gi;

  function classify(text) {
    const t = String(text || "").replace(ORG_NAMES, " ");
    const engg = (ENGG.test(t) || DEGREE_CS.test(t)) && !NOT_ENGG.test(t);
    const branches = engg ? BRANCHES.filter(([, re]) => re.test(t)).map(([n]) => n) : [];
    return { engg, branches, anyGrad: ANY_GRAD.test(t) };
  }

  root.JOB_FIELDS = { classify, BRANCH_NAMES };
})(typeof window !== "undefined" ? window : globalThis);
