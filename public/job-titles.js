// Keep manual titles verbatim, even if a later preset has the same spelling.
export const CUSTOM_JOB_TITLE = "__custom_job_title__";
export const hasCustomJobTitle = ad => ad?.job_title_custom === true || ad?.category === "other";
export const displayJobTitle = (ad, labels = {}) =>
  hasCustomJobTitle(ad) ? ad.job_title : (labels[ad.job_title] || ad.job_title);
