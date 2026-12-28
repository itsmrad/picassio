const names = new Intl.DisplayNames("en", { type: "language" });
export const AUTOMATIC = "auto";
/** What a person can say is spoken in a file. */
export const LANGUAGES = [
  { value: AUTOMATIC, label: "Detect the language" },
  ..."ar bn de en es fr gu hi id it ja kn ko ml mr nl pa pl pt ru ta te tr uk ur vi zh"
    .split(" ")
    .map((value) => ({ value, label: names.of(value) ?? value }))
    .sort((a, b) => a.label.localeCompare(b.label)),
];
