import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { chromium } from "playwright-core";

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.TEST_PORT || 5199);
const WEB_URL = `http://127.0.0.1:${PORT}`;
const API_URL = "http://127.0.0.1:9999";

const song = (id, title, artist = "Test Artist", extra = {}) => ({
  id,
  title,
  artist,
  album: "Test Album",
  duration: "3:00",
  duration_seconds: 180,
  genre: "Pop",
  language: "Hindi",
  mood_tag: "happy",
  tags: ["Hindi"],
  image: "",
  image_url: "",
  audio_url: "",
  preview_url: "",
  ...extra,
});

const USER = { id: "u-test", name: "Test Listener", email: "test@example.com", role: "user" };

const FEEDS = {
  Trending: {
    path: "/music/trending",
    body: [song("t1", "Trending Song One"), song("t2", "Trending Song Two")],
    marker: "Trending Song One",
  },
  Recommended: {
    path: "/ml/for-you",
    body: { songs: [song("r1", "Recommended Song One"), song("r2", "Recommended Song Two")] },
    marker: "Recommended Song One",
  },
  "Mood Mixes": {
    path: "/music/mood-mixes",
    body: {
      mixes: [
        {
          mood: "calm",
          label: "Calm Mix",
          tracks: [song("m1", "Calm Mix Track One", "Calm Artist", { mood_tag: "calm" })],
        },
        {
          mood: "happy",
          label: "Happy Mix",
          tracks: [song("m2", "Happy Mix Track One", "Happy Artist", { mood_tag: "happy" })],
        },
      ],
    },
    marker: "Calm Mix",
  },
  "Top 50": {
    path: "/music/top50",
    body: [song("p1", "Top 50 Song One"), song("p2", "Top 50 Song Two")],
    marker: "Top 50 Song One",
  },
  Ambient: {
    path: "/music/ambient",
    body: [song("a1", "Ambient Song One", "Ambient Artist", { genre: "Ambient" })],
    marker: "Ambient Song One",
  },
};

const ORDER = ["Trending", "Recommended", "Mood Mixes", "Top 50", "Ambient"];

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not ready yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function launchBrowser() {
  const channels = [process.env.PLAYWRIGHT_CHANNEL, "msedge", "chrome"].filter(Boolean);
  for (const channel of channels) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      // try the next installed browser
    }
  }
  return chromium.launch({ headless: true });
}

test("Discover tabs activate and replace content for all five tabs", { timeout: 90000 }, async () => {
  const viteBin = path.join(FRONTEND_DIR, "node_modules", "vite", "bin", "vite.js");
  const server = spawn(
    process.execPath,
    [viteBin, "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"],
    {
      cwd: FRONTEND_DIR,
      env: { ...process.env, VITE_API_BASE_URL: API_URL },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  let serverLog = "";
  server.stdout.on("data", (chunk) => (serverLog += chunk.toString()));
  server.stderr.on("data", (chunk) => (serverLog += chunk.toString()));

  let browser;
  try {
    await waitForServer(WEB_URL);
    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await context.addInitScript(
      ({ token, user }) => {
        localStorage.setItem("lyribotix_token", token);
        localStorage.setItem("lyribotix_user", JSON.stringify(user));
      },
      { token: "test-token", user: USER }
    );

    let ambientEmpty = false;
    const page = await context.newPage();
    await page.route(`${API_URL}/**`, async (route) => {
      const request = route.request();
      const headers = {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
        "access-control-allow-headers": "content-type,authorization",
      };
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers });
        return;
      }
      const { pathname } = new URL(request.url());
      const json = (body, status = 200) =>
        route.fulfill({ status, headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });

      if (pathname === "/auth/me") return json(USER);
      if (pathname === "/playlists" || pathname === "/library/liked" || pathname === "/library/artist-profiles") return json([]);
      if (pathname === "/library/recent") return json([]);
      if (pathname === "/music/popular") return json([song("n1", "New Release One"), song("n2", "New Release Two")]);
      if (pathname === "/ml/because-you-listened") {
        return json({ title: "Because you listened to Test Artist", songs: [song("b1", "Because Song One")] });
      }
      const feed = Object.values(FEEDS).find((item) => item.path === pathname);
      if (feed) {
        if (pathname === "/music/ambient" && ambientEmpty) return json([]);
        return json(feed.body);
      }
      return json([]);
    });

    await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
    await page.getByRole("tablist", { name: "Discover feeds" }).waitFor();
    assert.equal(await page.getByRole("tab").count(), 5, "Home should show five Discover tabs");

    const panel = page.getByRole("tabpanel");
    const seenContent = new Map();

    for (const name of ORDER) {
      const feed = FEEDS[name];
      await page.getByRole("tab", { name, exact: true }).click();

      const selected = await page.getByRole("tab", { name, exact: true }).getAttribute("aria-selected");
      assert.equal(selected, "true", `${name} tab should become active`);
      const selectedTabs = await page.locator('[role="tab"][aria-selected="true"]').allInnerTexts();
      assert.deepEqual(selectedTabs, [name], `Only ${name} should be selected`);

      await page.waitForFunction(
        (label) => {
          const el = document.querySelector('[role="tabpanel"]');
          return Boolean(el) && el.getAttribute("aria-label") === label && !el.querySelector('[role="status"]');
        },
        name
      );
      assert.equal(await panel.getAttribute("aria-label"), name, "Panel should read the selected tab");
      assert.equal(await panel.locator(".tab-feed-title").innerText(), name, "Panel title should match the tab");

      const text = await panel.innerText();
      assert.ok(text.includes(feed.marker), `${name} should show its own songs (missing "${feed.marker}")`);
      assert.equal(await panel.locator(".error-state").count(), 0, `${name} should not show an error`);
      seenContent.set(name, text);
    }

    const unique = new Set(seenContent.values());
    assert.equal(unique.size, 5, "Every tab should show different content");

    // Empty data must show a clear message instead of an empty panel.
    ambientEmpty = true;
    await page.getByRole("tab", { name: "Trending", exact: true }).click();
    await page.waitForFunction(() => {
      const el = document.querySelector('[role="tabpanel"]');
      return el?.getAttribute("aria-label") === "Trending" && !el.querySelector('[role="status"]');
    });
    await page.getByRole("tab", { name: "Ambient", exact: true }).click();
    await page.waitForFunction(() => {
      const el = document.querySelector('[role="tabpanel"]');
      return el?.getAttribute("aria-label") === "Ambient" && !el.querySelector('[role="status"]');
    });
    const emptyText = await panel.innerText();
    assert.ok(emptyText.includes("No songs in Ambient right now"), "Empty tab should show a clear empty message");
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.kill();
    if (server.exitCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          server.kill("SIGKILL");
          resolve();
        }, 3000);
        server.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
});
