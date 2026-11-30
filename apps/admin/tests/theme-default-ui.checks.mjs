import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:3027";
const require = createRequire(import.meta.url);
const next = require.resolve("next/dist/bin/next");
const cwd = resolve(import.meta.dirname, "..");
const server = spawn(process.execPath, [next, "dev", "-H", "127.0.0.1", "-p", "3027"], {
  cwd,
  env: { ...process.env, NEXT_PUBLIC_API_BASE_URL: origin },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
server.stdout.on("data", (chunk) => (output += chunk));
server.stderr.on("data", (chunk) => (output += chunk));

async function ready() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      if ((await fetch(`${origin}/login`)).ok) return;
    } catch {}
    await delay(500);
  }
  throw new Error(`Admin Next server did not start. ${output}`);
}

let browser;
const hydrationErrors = [];

async function inspect({ system, stored }) {
  const context = await browser.newContext({ colorScheme: system, serviceWorkers: "block" });
  if (stored) await context.addInitScript((value) => localStorage.setItem("beryl_admin_theme", value), stored);
  const page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() === "error" && /hydration|did not match|server rendered/i.test(message.text())) {
      hydrationErrors.push(message.text());
    }
  });
  await page.route("**/api/v1/admin/auth/me", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ success: true, data: { admin: { userId: "test", fullName: "Test Admin", email: "test@example.com", role: "ADMIN", active: true } } }),
  }));
  await page.goto(origin);
  const brandLogo = page.locator(".admin-brand-logo");
  await brandLogo.waitFor();
  assert.equal(await brandLogo.evaluate((image) => image.complete && image.naturalWidth > 0), true);
  assert.equal(await brandLogo.getAttribute("src"), "/brand/beryl-shelter-logo.png");
  assert.equal(await page.locator('link[rel="icon"]').getAttribute("href"), "/brand/beryl-shelter-logo.png");
  const profileButton = page.locator(".admin-profile-menu > button");
  await profileButton.click();
  assert.equal(await profileButton.getAttribute("aria-expanded"), "true");
  await page.locator(".admin-profile-popover").waitFor();
  assert.equal(await profileButton.locator(".admin-profile-chevron svg path").getAttribute("d"), "m6 9 6 6 6-6");
  await profileButton.click();
  assert.equal(await profileButton.getAttribute("aria-expanded"), "false");
  const preference = stored ?? "light";
  const effective = preference === "system" ? system : preference;
  await page.getByRole("radio", { name: `${preference[0].toUpperCase()}${preference.slice(1)} theme`, checked: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    colorScheme: document.documentElement.style.colorScheme,
    stored: localStorage.getItem("beryl_admin_theme"),
  })), { theme: effective, colorScheme: effective, stored: stored ?? null });
  if (effective === "dark") {
    const heading = await page.evaluate(() => {
      const title = document.querySelector(".admin-page-heading h1");
      const description = document.querySelector(".admin-page-heading p");
      if (!title || !description) return null;
      const swatch = document.createElement("span");
      swatch.style.color = "var(--muted)";
      document.body.append(swatch);
      const muted = getComputedStyle(swatch).color;
      swatch.remove();
      return {
        title: getComputedStyle(title).color,
        ink: getComputedStyle(document.body).color,
        description: getComputedStyle(description).color,
        muted,
      };
    });
    assert.ok(heading);
    assert.equal(heading.title, heading.ink);
    assert.equal(heading.description, heading.muted);
  }
  await context.close();
}

try {
  await ready();
  browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true });
  await inspect({ system: "dark" });
  await inspect({ system: "light" });
  await inspect({ system: "dark", stored: "system" });
  await inspect({ system: "light", stored: "dark" });
  await inspect({ system: "dark", stored: "light" });
  assert.deepEqual(hydrationErrors, []);
  console.log("Admin default Light and explicit System/Dark preferences passed in browser");
} finally {
  await browser?.close();
  server.kill();
}
