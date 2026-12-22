// Builds all profile cards as SVG files, using only this repo + the GitHub API.
// Runs in GitHub Actions (Node 20+, no npm packages).
//
// Output (in OUT_DIR):
//   stats.svg           GitHub stats card
//   top-langs.svg       most used languages card
//   streak.svg          contribution streak card
//   activity-graph.svg  last 31 days contribution line graph
//   skills.svg          skill icons, built from assets/icons/*.svg
//
// Env:
//   GITHUB_TOKEN  token for the GitHub GraphQL API (not needed with MOCK=1)
//   GH_USERNAME   GitHub username (default: readoy-cse)
//   OUT_DIR       output folder (default: dist)
//   MOCK=1        use fake data, for testing on your own PC

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const USER = process.env.GH_USERNAME || "readoy-cse";
const OUT_DIR = process.env.OUT_DIR || "dist";
const ICON_DIR = "assets/icons";

// ---------------------------------------------------------------- settings --
// Skill icons, in display order. Each name = a file in assets/icons/<name>.svg
const SKILLS = [
  "c", "cs", "cpp", "python", "java", "js", "ts",
  "linux", "ubuntu", "debian", "centos", "powershell",
  "docker", "kubernetes", "jenkins", "githubactions", "gitlab", "git", "github",
  "nginx", "ansible", "terraform", "prometheus", "grafana", "aws", "azure", "proxmox", "virtualbox",
  "express", "mongodb", "mysql", "firebase", "prisma", "postman", "nodejs",
  "react", "next", "tailwind", "html", "css",
  "figma", "ai", "ps", "arduino", "vscode", "n8n", "windows", "vim", "nano",
];
const SKILLS_PER_LINE = 13;
const LANGS_COUNT = 8;
const HIDE_LANGS = []; // e.g. ["HTML", "CSS"]

// Tokyo Night theme
const T = {
  bg: "#1a1b27",
  border: "#2f334d",
  title: "#70a5fd",
  text: "#a9b1d6",
  value: "#38bdae",
  icon: "#bf91f3",
  accent: "#F85D7F",
  grid: "#ffffff1f",
};
const FONT = `font-family="'Segoe UI', Ubuntu, 'Helvetica Neue', sans-serif"`;

// ------------------------------------------------------------------- data --
async function gql(query, variables = {}) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is not set");
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) {
    throw new Error(
      `GitHub API error: ${JSON.stringify(json.errors || json)}\n` +
        "If this says 'not accessible', add a classic token (scope: read:user) as repo secret CARDS_TOKEN.",
    );
  }
  return json.data;
}

async function fetchData() {
  if (process.env.MOCK === "1") return mockData();

  const profile = await gql(
    `query($login:String!){ user(login:$login){
      name login
      pullRequests{ totalCount }
      issues{ totalCount }
      repositoriesContributedTo(contributionTypes:[COMMIT,PULL_REQUEST,ISSUE,REPOSITORY]){ totalCount }
      contributionsCollection{ contributionYears totalCommitContributions restrictedContributionsCount }
    } }`,
    { login: USER },
  );
  const u = profile.user;

  // All owned, non-fork repos (paged, 100 at a time)
  const repos = [];
  let cursor = null;
  do {
    const d = await gql(
      `query($login:String!,$after:String){ user(login:$login){
        repositories(ownerAffiliations:OWNER, isFork:false, first:100, after:$after){
          pageInfo{ hasNextPage endCursor }
          nodes{ stargazerCount languages(first:10, orderBy:{field:SIZE, direction:DESC}){ edges{ size node{ name color } } } }
        } } }`,
      { login: USER, after: cursor },
    );
    const r = d.user.repositories;
    repos.push(...r.nodes);
    cursor = r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null;
  } while (cursor);

  // Contribution calendar for every year (for streaks + graph)
  const now = new Date();
  const years = u.contributionsCollection.contributionYears;
  const parts = years.map((y) => {
    const to = y === now.getUTCFullYear() ? now.toISOString() : `${y}-12-31T23:59:59Z`;
    return `y${y}: contributionsCollection(from:"${y}-01-01T00:00:00Z", to:"${to}"){
      contributionCalendar{ weeks{ contributionDays{ date contributionCount } } } }`;
  });
  const cal = await gql(`query($login:String!){ user(login:$login){ ${parts.join("\n")} } }`, { login: USER });
  const today = now.toISOString().slice(0, 10);
  const days = Object.values(cal.user)
    .flatMap((c) => c.contributionCalendar.weeks.flatMap((w) => w.contributionDays))
    .map((d) => ({ date: d.date, count: d.contributionCount }))
    .filter((d) => d.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date));

  // Languages: total bytes per language across all repos
  const langs = {};
  for (const r of repos) {
    for (const e of r.languages.edges) {
      if (HIDE_LANGS.includes(e.node.name)) continue;
      langs[e.node.name] ??= { name: e.node.name, color: e.node.color || "#858585", size: 0 };
      langs[e.node.name].size += e.size;
    }
  }

  return {
    name: u.name || u.login,
    stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
    commits: u.contributionsCollection.totalCommitContributions + u.contributionsCollection.restrictedContributionsCount,
    prs: u.pullRequests.totalCount,
    issues: u.issues.totalCount,
    contributedTo: u.repositoriesContributedTo.totalCount,
    langs: Object.values(langs).sort((a, b) => b.size - a.size),
    days,
  };
}

function mockData() {
  const days = [];
  for (let i = 500; i >= 0; i--) {
    const date = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
    days.push({ date, count: i < 9 ? 1 + (i % 4) : Math.random() < 0.35 ? 0 : Math.floor(Math.random() * 14) });
  }
  return {
    name: "Mock User", stars: 84, commits: 149, prs: 66, issues: 3, contributedTo: 2, days,
    langs: [
      ["JavaScript", "#f1e05a", 900], ["HTML", "#e34c26", 500], ["CSS", "#563d7c", 300], ["Python", "#3572A5", 250],
      ["Shell", "#89e051", 120], ["Dockerfile", "#384d54", 60], ["C", "#555555", 50], ["Java", "#b07219", 30], ["Go", "#00ADD8", 5],
    ].map(([name, color, size]) => ({ name, color, size })),
  };
}

// ---------------------------------------------------------------- helpers --
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
const num = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n));
const fmtDate = (iso, withYear = true) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(withYear && { year: "numeric" }), timeZone: "UTC" });

const card = (w, h, label, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" ${FONT} role="img" aria-label="${esc(label)}">
<title>${esc(label)}</title>
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="6" fill="${T.bg}" stroke="${T.border}"/>
${body}
</svg>
`;

// Octicons (MIT, github.com/primer/octicons), 16x16
const ICONS = {
  star: "M8 .25a.75.75 0 01.673.418l1.882 3.815 4.21.612a.75.75 0 01.416 1.279l-3.046 2.97.719 4.192a.75.75 0 01-1.088.791L8 12.347l-3.766 1.98a.75.75 0 01-1.088-.79l.72-4.194L.818 6.374a.75.75 0 01.416-1.28l4.21-.611L7.327.668A.75.75 0 018 .25zm0 2.445L6.615 5.5a.75.75 0 01-.564.41l-3.097.45 2.24 2.184a.75.75 0 01.216.664l-.528 3.084 2.769-1.456a.75.75 0 01.698 0l2.77 1.456-.53-3.084a.75.75 0 01.216-.664l2.24-2.183-3.096-.45a.75.75 0 01-.564-.41L8 2.694v.001z",
  commit: "M1.643 3.143L.427 1.927A.25.25 0 000 2.104V5.75c0 .138.112.25.25.25h3.646a.25.25 0 00.177-.427L2.715 4.215a6.5 6.5 0 11-1.18 4.458.75.75 0 10-1.493.154 8.001 8.001 0 101.6-5.684zM7.75 4a.75.75 0 01.75.75v2.992l2.028.812a.75.75 0 01-.557 1.392l-2.5-1A.75.75 0 017 8.25v-3.5A.75.75 0 017.75 4z",
  pr: "M7.177 3.073L9.573.677A.25.25 0 0110 .854v4.792a.25.25 0 01-.427.177L7.177 3.427a.25.25 0 010-.354zM3.75 2.5a.75.75 0 100 1.5.75.75 0 000-1.5zm-2.25.75a2.25 2.25 0 113 2.122v5.256a2.251 2.251 0 11-1.5 0V5.372A2.25 2.25 0 011.5 3.25zM11 2.5h-1V4h1a1 1 0 011 1v5.628a2.251 2.251 0 101.5 0V5A2.5 2.5 0 0011 2.5zm1 10.25a.75.75 0 111.5 0 .75.75 0 01-1.5 0zM3.75 12a.75.75 0 100 1.5.75.75 0 000-1.5z",
  issue: "M8 9.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM8 0a8 8 0 100 16A8 8 0 008 0zM1.5 8a6.5 6.5 0 1113 0 6.5 6.5 0 01-13 0z",
  repo: "M2 2.5A2.5 2.5 0 014.5 0h8.75a.75.75 0 01.75.75v12.5a.75.75 0 01-.75.75h-2.5a.75.75 0 110-1.5h1.75v-2h-8a1 1 0 00-.714 1.7.75.75 0 01-1.072 1.05A2.495 2.495 0 012 11.5v-9zm10.5-1V9h-8c-.356 0-.694.074-1 .208V2.5a1 1 0 011-1h8zM5 12.25v3.25a.25.25 0 00.4.2l1.45-1.087a.25.25 0 01.3 0L8.6 15.7a.25.25 0 00.4-.2v-3.25a.25.25 0 00-.25-.25h-3.5a.25.25 0 00-.25.25z",
};

// ------------------------------------------------------------------ cards --
// Stats (480x200) and Languages (304x200) share the same height on purpose:
// README widths 60% / 38% keep them the same height on one line.
function statsCard(d) {
  const year = new Date().getUTCFullYear();
  const thisYear = d.days.filter((x) => x.date.startsWith(String(year))).reduce((s, x) => s + x.count, 0);
  const rows = [
    ["star", "Total Stars Earned", d.stars],
    ["commit", `Total Commits (${year})`, d.commits],
    ["pr", "Total PRs", d.prs],
    ["issue", "Total Issues", d.issues],
    ["repo", "Contributed to (last year)", d.contributedTo],
  ];
  const body = rows
    .map(([icon, label, v], i) => {
      const y = 68 + i * 26;
      return `<g transform="translate(25 ${y})">
  <svg x="0" y="-12" width="16" height="16" viewBox="0 0 16 16" fill="${T.icon}"><path d="${ICONS[icon]}"/></svg>
  <text x="26" y="0" font-size="14" font-weight="600" fill="${T.text}">${label}:</text>
  <text x="250" y="0" font-size="14" font-weight="700" fill="${T.value}">${num(v)}</text>
</g>`;
    })
    .join("\n");

  const r = 48, cx = 395, cy = 112, circ = 2 * Math.PI * r;
  const ring = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${T.title}" stroke-opacity="0.2" stroke-width="7"/>
<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${T.title}" stroke-width="7" stroke-linecap="round"
  stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${(circ * (1 - Math.min(1, thisYear / 1000))).toFixed(1)}" transform="rotate(-90 ${cx} ${cy})"/>
<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="22" font-weight="800" fill="${T.value}">${num(thisYear)}</text>
<text x="${cx}" y="${cy + 22}" text-anchor="middle" font-size="10" fill="${T.text}">in ${year}</text>`;

  return card(480, 200, `${d.name}'s GitHub Stats`,
    `<text x="25" y="35" font-size="18" font-weight="600" fill="${T.title}">${esc(d.name)}'s GitHub Stats</text>
${body}
${ring}`);
}

function langsCard(d) {
  const top = d.langs.slice(0, LANGS_COUNT);
  const total = top.reduce((s, l) => s + l.size, 0) || 1;
  const barW = 254;
  let x = 25;
  const bar = top
    .map((l) => {
      const w = (barW * l.size) / total;
      const s = `<rect x="${x.toFixed(2)}" y="52" width="${w.toFixed(2)}" height="8" fill="${l.color}"/>`;
      x += w;
      return s;
    })
    .join("");
  const list = top
    .map((l, i) => {
      const cx = 25 + (i % 2) * 135, cy = 88 + Math.floor(i / 2) * 26;
      const pct = ((100 * l.size) / total).toFixed(1);
      return `<circle cx="${cx + 5}" cy="${cy - 4}" r="5" fill="${l.color}"/>
<text x="${cx + 16}" y="${cy}" font-size="12" font-weight="600" fill="${T.text}">${esc(l.name)} <tspan fill="${T.value}">${pct}%</tspan></text>`;
    })
    .join("\n");
  return card(304, 200, "Most Used Languages",
    `<text x="25" y="35" font-size="18" font-weight="600" fill="${T.title}">Most Used Languages</text>
<clipPath id="bar"><rect x="25" y="52" width="${barW}" height="8" rx="4"/></clipPath>
<g clip-path="url(#bar)">${bar || `<rect x="25" y="52" width="${barW}" height="8" fill="${T.border}"/>`}</g>
${list || `<text x="25" y="95" font-size="12" fill="${T.text}">No language data yet</text>`}`);
}

function streaks(days) {
  // Longest streak
  let best = { len: 0, start: null, end: null }, run = 0, runStart = null;
  for (const d of days) {
    if (d.count > 0) {
      if (run === 0) runStart = d.date;
      run++;
      if (run > best.len) best = { len: run, start: runStart, end: d.date };
    } else run = 0;
  }
  // Current streak: count back from today (today may still be 0 without breaking it)
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--;
  const end = i >= 0 ? days[i].date : null;
  let len = 0;
  while (i >= 0 && days[i].count > 0) { len++; i--; }
  const cur = { len, start: len ? days[i + 1].date : null, end: len ? end : null };
  return { best, cur };
}

function streakCard(d) {
  const total = d.days.reduce((s, x) => s + x.count, 0);
  const first = d.days.find((x) => x.count > 0)?.date || d.days[0]?.date;
  const { best, cur } = streaks(d.days);
  const range = (s) => (s.len ? `${fmtDate(s.start, false)} - ${fmtDate(s.end, false)}` : "No streak yet");
  const W = 800, col = W / 3;

  const r = 42, cx = col * 1.5, cy = 82;
  return card(W, 200, "GitHub Contribution Streak",
    `<line x1="${col}" y1="28" x2="${col}" y2="172" stroke="${T.border}"/>
<line x1="${col * 2}" y1="28" x2="${col * 2}" y2="172" stroke="${T.border}"/>

<text x="${col / 2}" y="88" text-anchor="middle" font-size="32" font-weight="700" fill="${T.value}">${num(total)}</text>
<text x="${col / 2}" y="122" text-anchor="middle" font-size="14" font-weight="600" fill="${T.title}">Total Contributions</text>
<text x="${col / 2}" y="146" text-anchor="middle" font-size="12" fill="${T.text}">${first ? `${fmtDate(first)} - Present` : ""}</text>

<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${T.accent}" stroke-width="5"/>
<path d="M${cx} ${cy - r - 14} c-7 7 -10 12 -6 19 c-4 -2 -6 -5 -6 -9 c-6 8 -2 18 12 18 c14 0 18 -10 12 -18 c0 4 -2 7 -6 9 c4 -7 1 -12 -6 -19z" fill="${T.accent}" stroke="${T.bg}" stroke-width="3"/>
<text x="${cx}" y="${cy + 11}" text-anchor="middle" font-size="30" font-weight="700" fill="${T.value}">${cur.len}</text>
<text x="${cx}" y="150" text-anchor="middle" font-size="14" font-weight="700" fill="${T.accent}">Current Streak</text>
<text x="${cx}" y="172" text-anchor="middle" font-size="12" fill="${T.text}">${range(cur)}</text>

<text x="${col * 2.5}" y="88" text-anchor="middle" font-size="32" font-weight="700" fill="${T.value}">${best.len}</text>
<text x="${col * 2.5}" y="122" text-anchor="middle" font-size="14" font-weight="600" fill="${T.title}">Longest Streak</text>
<text x="${col * 2.5}" y="146" text-anchor="middle" font-size="12" fill="${T.text}">${range(best)}</text>`);
}

function niceStep(max) {
  const raw = max / 7;
  const pow = 10 ** Math.floor(Math.log10(raw || 1));
  for (const m of [1, 2, 5, 10]) if (m * pow >= raw) return Math.max(1, m * pow);
  return 10 * pow;
}

// Smooth curve that never dips below 0 (monotone cubic, Fritsch-Carlson)
function smoothPath(pts) {
  const n = pts.length;
  if (n < 2) return "";
  const h = pts[1][0] - pts[0][0];
  const d = [];
  for (let k = 0; k < n - 1; k++) d.push((pts[k + 1][1] - pts[k][1]) / h);
  const m = new Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let k = 1; k < n - 1; k++) m[k] = d[k - 1] * d[k] <= 0 ? 0 : (d[k - 1] + d[k]) / 2;
  for (let k = 0; k < n - 1; k++) {
    if (d[k] === 0) { m[k] = 0; m[k + 1] = 0; continue; }
    const a = m[k] / d[k], b = m[k + 1] / d[k], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[k] = t * a * d[k]; m[k + 1] = t * b * d[k]; }
  }
  let p = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let k = 0; k < n - 1; k++) {
    const [x0, y0] = pts[k], [x1, y1] = pts[k + 1];
    p += ` C${(x0 + h / 3).toFixed(1)},${(y0 + (m[k] * h) / 3).toFixed(1)} ${(x1 - h / 3).toFixed(1)},${(y1 - (m[k + 1] * h) / 3).toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return p;
}

function activityGraph(d) {
  const days = d.days.slice(-31);
  const W = 1200, H = 420, L = 80, R = 40, Tp = 75, B = 75;
  const pw = W - L - R, ph = H - Tp - B;
  const max = Math.max(...days.map((x) => x.count), 0);
  const step = niceStep(Math.max(max, 4));
  const top = Math.max(step * Math.ceil(max / step), step * 2);
  const x = (i) => L + (pw * i) / (days.length - 1);
  const y = (v) => Tp + ph - (ph * v) / top;
  const line = smoothPath(days.map((x0, i) => [x(i), y(x0.count)]));
  const area = `${line} L${x(days.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;

  let grid = "";
  for (let v = 0; v <= top; v += step) {
    grid += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${T.grid}" stroke-dasharray="3 3"/>`;
    grid += `<text x="${L - 12}" y="${y(v) + 4}" text-anchor="end" font-size="13" fill="${T.text}">${v}</text>\n`;
  }
  days.forEach((x0, i) => {
    grid += `<line x1="${x(i)}" x2="${x(i)}" y1="${Tp}" y2="${y(0)}" stroke="${T.grid}" stroke-dasharray="3 3"/>`;
    grid += `<text x="${x(i)}" y="${y(0) + 22}" text-anchor="middle" font-size="13" fill="${T.text}">${Number(x0.date.slice(8, 10))}</text>\n`;
  });
  const dots = days
    .map((x0, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(x0.count).toFixed(1)}" r="5" fill="${T.accent}"><title>${x0.date}: ${x0.count} contributions</title></circle>`)
    .join("\n");

  return card(W, H, `${d.name}'s Contribution Graph`,
    `<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${T.title}" stop-opacity="0.3"/><stop offset="1" stop-color="${T.title}" stop-opacity="0"/></linearGradient></defs>
<text x="${W / 2}" y="40" text-anchor="middle" font-size="20" font-weight="600" fill="${T.title}">${esc(d.name)}'s Contribution Graph</text>
${grid}
<path d="${area}" fill="url(#fade)"/>
<path d="${line}" fill="none" stroke="${T.title}" stroke-width="4" stroke-linecap="round"/>
${dots}
<text x="${L + pw / 2}" y="${H - 18}" text-anchor="middle" font-size="14" font-weight="600" fill="${T.text}">Days</text>
<text transform="translate(26 ${Tp + ph / 2}) rotate(-90)" text-anchor="middle" font-size="14" font-weight="600" fill="${T.text}">Contributions</text>`);
}

// Skill icons: each icon is a 256x256 SVG; placed on a grid, ids made unique.
function skillsCard() {
  const cell = 300, size = 256, px = 48 / size;
  const icons = SKILLS.map((name, i) => {
    let s = readFileSync(join(ICON_DIR, `${name}.svg`), "utf8").trim();
    const ids = [...s.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    for (const id of ids) {
      s = s
        .replaceAll(`id="${id}"`, `id="s${i}-${id}"`)
        .replaceAll(`url(#${id})`, `url(#s${i}-${id})`)
        .replaceAll(`href="#${id}"`, `href="#s${i}-${id}"`);
    }
    const x = (i % SKILLS_PER_LINE) * cell, y = Math.floor(i / SKILLS_PER_LINE) * cell;
    return s.replace(/^<svg\b/, `<svg x="${x}" y="${y}"`);
  });
  const cols = Math.min(SKILLS.length, SKILLS_PER_LINE), rows = Math.ceil(SKILLS.length / SKILLS_PER_LINE);
  const vw = cols * cell - (cell - size), vh = rows * cell - (cell - size);
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${(vw * px).toFixed(2)}" height="${(vh * px).toFixed(2)}" viewBox="0 0 ${vw} ${vh}" fill="none" role="img" aria-label="Skills: ${SKILLS.join(", ")}">
${icons.join("\n")}
</svg>
`;
}

// ------------------------------------------------------------------- main --
const data = await fetchData();
mkdirSync(OUT_DIR, { recursive: true });
const out = {
  "stats.svg": statsCard(data),
  "top-langs.svg": langsCard(data),
  "streak.svg": streakCard(data),
  "activity-graph.svg": activityGraph(data),
  "skills.svg": skillsCard(),
};
for (const [file, svg] of Object.entries(out)) {
  writeFileSync(join(OUT_DIR, file), svg);
  console.log(`wrote ${join(OUT_DIR, file)} (${svg.length} bytes)`);
}
