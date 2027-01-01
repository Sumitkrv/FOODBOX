const browsers = [["Edg", "Microsoft Edge"], ["OPR", "Opera"], ["SamsungBrowser", "Samsung Internet"], ["Firefox", "Firefox"], ["FxiOS", "Firefox"], ["CriOS", "Chrome"], ["Chrome", "Chrome"], ["Safari", "Safari"]];
const systems = [["Android", "Android"], ["iPhone", "iPhone"], ["iPad", "iPad"], ["Windows", "Windows"], ["Mac OS X", "macOS"], ["CrOS", "ChromeOS"], ["Linux", "Linux"]];
const find = (list, agent) => list.find(([mark]) => agent.includes(mark))?.[1];

// Only a readable label is kept. The full browser string can identify a person.
export function deviceLabel(agent = "") {
  return { browser: find(browsers, agent), system: find(systems, agent) };
}
