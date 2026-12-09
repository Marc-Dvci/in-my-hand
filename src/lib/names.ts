/** "moonshotai.kimi-k2.5 + qwen.qwen3-vl-235b-a22b-instruct" as people say it: "Kimi K2.5 and Qwen3-VL". */
export function modelNames(ids: string): string {
  const name = (id: string) => {
    const m = id.trim().replace(/^[a-z]+\./, '');
    if (/kimi-k([\d.]+)/i.test(m)) return `Kimi K${m.match(/kimi-k([\d.]+)/i)![1]}`;
    if (/qwen(\d[\d.]*)-vl/i.test(m)) return `Qwen${m.match(/qwen(\d[\d.]*)-vl/i)![1]}-VL`;
    return m;
  };
  return ids.split('+').map(name).join(' and ');
}
