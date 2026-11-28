export function buildOscarCallGreeting(userName: string, date = new Date()): string {
  const cairoHour = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(date));
  const salutation = cairoHour >= 5 && cairoHour < 12 ? "صباح الخير" : "مساء الخير";
  const name = userName.trim() || "صاحب الحساب";
  const titledName = /^(?:مستر|mr\.?)(?:\s|$)/i.test(name) ? name : `مستر ${name}`;
  return `${salutation}، أنا مساعد ${titledName}. سعيد بالتواصل مع حضرتك. أقدر أساعد حضرتك في إيه؟`;
}
