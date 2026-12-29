/** 나서기 몇 분 전에 울릴지 */
export const REMIND_MINUTES = 15;

/** 나설 시간을 달력에 넣는 파일 */
export function reminderFile({ title, details, at }: { title: string; details: string; at: Date }): File {
  const stamp = (date: Date) => date.toISOString().replace(/[-:]|\.\d+/g, "");
  const escape = (text: string) => text.replace(/[\\;,]/g, "\\$&").replace(/\n/g, "\\n");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//tonggeum//KO",
    "BEGIN:VEVENT",
    `UID:${at.getTime()}@tonggeum`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(at)}`,
    `DTEND:${stamp(at)}`,
    `SUMMARY:${escape(title)}`,
    `DESCRIPTION:${escape(details)}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escape(title)}`,
    `TRIGGER:-PT${REMIND_MINUTES}M`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR"
  ];
  return new File([lines.join("\r\n")], "막차.ics", { type: "text/calendar" });
}

export function saveFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = Object.assign(document.createElement("a"), { href: url, download: file.name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
