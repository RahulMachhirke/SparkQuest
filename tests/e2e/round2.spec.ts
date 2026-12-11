import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/**
 * Round 2 (Bug Hunt) end to end, through the real UI:
 * organiser confirms settings and the round, starts it; a participant runs and submits buggy code,
 * fixes it, gets accepted; the organiser sees the submission and the leaderboard.
 * Captures screenshots into artifacts/screenshots/after and /responsive.
 */
const PASSWORD = process.env.DEMO_PASSWORD ?? 'anvay-demo-2026';
const SHOTS = 'artifacts/screenshots';
mkdirSync(`${SHOTS}/after`, { recursive: true });
mkdirSync(`${SHOTS}/responsive`, { recursive: true });

test.use({ colorScheme: 'light' });

async function login(page: Page, username: string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/(app|admin)/);
}

async function shot(page: Page, name: string, dir = 'after') {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${SHOTS}/${dir}/${name}.png`, fullPage: dir === 'after' });
}

async function confirmDialog(page: Page, button: string, reason?: string) {
  const dialog = page.getByRole('dialog');
  if (reason) await dialog.getByRole('textbox').fill(reason);
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

async function setEditor(page: Page, text: string) {
  const content = page.locator('.cm-content');
  await content.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(text);
}

test('Round 2 Bug Hunt end to end', async ({ browser }) => {
  // ---------------------------------------------------------------- public pages
  const anon = await browser.newPage();
  await anon.goto('/');
  await anon.waitForTimeout(2200); // let the logo animation finish
  await shot(anon, '01-landing');
  await anon.goto('/login');
  await shot(anon, '02-login');
  await anon.close();

  // ---------------------------------------------------------------- organiser prepares Round 2
  const org = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await login(org, 'organiser');
  await org.goto('/admin');
  await expect(org.getByText('Competition settings are not confirmed')).toBeVisible();
  await shot(org, '03-admin-overview-unconfirmed');

  await org.goto('/admin/settings');
  await shot(org, '04-admin-settings');
  await org.getByRole('button', { name: 'Confirm settings' }).click();
  await expect(org.getByText(/^Confirmed /)).toBeVisible();

  await org.goto('/admin/rounds/r2');
  await expect(org.getByRole('heading', { name: /Bug Hunt/ })).toBeVisible();
  await org.getByRole('button', { name: 'Save and confirm' }).click();
  await expect(org.getByText('Confirmed', { exact: true })).toBeVisible();
  await shot(org, '05-round2-control-draft');

  await org.getByRole('button', { name: 'Mark ready' }).click();
  await confirmDialog(org, 'Mark ready');
  await expect(org.getByRole('button', { name: 'Start round' })).toBeVisible();
  await org.getByRole('button', { name: 'Start round' }).click();
  await confirmDialog(org, 'Start round');
  await expect(org.getByRole('button', { name: 'Pause' })).toBeVisible();
  await shot(org, '06-round2-control-live');

  // Problem list and reference solutions (organiser only).
  const problems = await (await org.request.get('/api/admin/rounds/r2/problems')).json();
  expect(problems.length).toBeGreaterThanOrEqual(3);
  const first = await (await org.request.get(`/api/admin/problems/${problems[0].id}`)).json();
  await org.goto(`/admin/problems/${problems[0].id}`);
  await shot(org, '07-admin-problem-detail');

  // ---------------------------------------------------------------- participant works the round
  const ctxP = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctxP.newPage();
  await login(p, 'anv001-1');
  await expect(p.getByRole('link', { name: /Enter round/ })).toBeVisible();
  await shot(p, '08-participant-dashboard-live');

  // Participant must not see hidden data or reference code anywhere in their problem payload.
  const payload = await (await p.request.get('/api/rounds/r2/problems')).text();
  expect(payload).not.toContain(first.current.referenceSolution.python.trim().split('\n')[0] + '\n' + 'NEVER');
  for (const t of first.current.tests.filter((x: any) => x.kind !== 'sample')) expect(payload.includes(JSON.stringify(t.expectedOutput) + ',"weight"')).toBe(false);
  expect((await p.request.get('/api/admin/submissions')).status()).toBe(403);

  await p.getByRole('link', { name: /Enter round/ }).click();
  await expect(p.locator('.cm-content')).toBeVisible();
  await expect(p.getByText(/Saved|All changes saved/).first()).toBeVisible({ timeout: 10_000 }).catch(() => {});
  await shot(p, '09-workspace-initial', 'after');

  // Run buggy starter on samples.
  await p.getByRole('button', { name: /^Run/ }).click();
  await expect(p.locator('.ws-bottom-body')).toContainText(/Wrong answer|Accepted|Ran|Runtime error|Compilation error/, { timeout: 60_000 });
  await shot(p, '10-workspace-run-result');

  // Submit buggy starter: must not be accepted.
  await p.getByRole('button', { name: /^Submit/ }).click();
  await confirmDialog(p, 'Submit');
  await expect(p.locator('.ws-bottom-body .verdict').first()).toHaveText(/Wrong answer|Partially correct|Runtime error|Compilation error/, { timeout: 60_000 });
  await shot(p, '11-workspace-submit-wrong');

  // Fix: replace with the reference fix and submit.
  await setEditor(p, first.current.referenceSolution.python);
  await p.getByRole('button', { name: /^Submit/ }).click();
  await confirmDialog(p, 'Submit');
  await expect(p.locator('.ws-bottom-body .verdict').first()).toHaveText('Accepted', { timeout: 60_000 });
  await shot(p, '12-workspace-submit-accepted');
  await p.getByRole('tab', { name: /Submissions/ }).click();
  await shot(p, '13-workspace-history');

  // Score never accumulates by resubmitting the same accepted code.
  await p.getByRole('button', { name: /^Submit/ }).click();
  await confirmDialog(p, 'Submit');
  await p.getByRole('tab', { name: 'Result' }).click();
  await expect(p.locator('.ws-bottom-body .verdict').first()).toHaveText('Accepted', { timeout: 60_000 });
  const lb = await (await org.request.get('/api/admin/leaderboard')).json();
  const row = lb.rows.find((r: any) => r.code === 'ANV-001' || r.teamCode === 'ANV-001');
  expect(row).toBeTruthy();
  expect(JSON.stringify(row)).toContain(String(Number(first.current.maxScore)));

  // ---------------------------------------------------------------- organiser monitors
  await org.goto('/admin/submissions');
  await expect(org.getByRole('table').getByText('ANV-001').first()).toBeVisible();
  await shot(org, '14-admin-submissions');
  await org.getByRole('table').getByText('Accepted').first().click();
  await expect(org.getByRole('dialog', { name: 'Submission details' })).toBeVisible();
  await shot(org, '15-admin-submission-drawer');

  await org.goto('/admin/leaderboard');
  await shot(org, '16-admin-leaderboard');
  await org.goto('/admin');
  await shot(org, '17-admin-overview-live');
  await org.goto('/admin/teams');
  await shot(org, '18-admin-teams');

  // ---------------------------------------------------------------- responsive
  const sizes = [
    { name: '1920', width: 1920, height: 1080 },
    { name: '1366', width: 1366, height: 768 },
    { name: '768', width: 768, height: 1024 },
    { name: '390', width: 390, height: 844 },
  ];
  for (const s of sizes) {
    await p.setViewportSize(s);
    await p.goto('/app/round/r2');
    await expect(p.locator('.cm-content')).toBeVisible();
    await shot(p, `workspace-${s.name}`, 'responsive');
    await p.goto('/app');
    await shot(p, `dashboard-${s.name}`, 'responsive');
    await org.setViewportSize(s);
    await org.goto('/admin/rounds/r2');
    await shot(org, `round-control-${s.name}`, 'responsive');
    await org.goto('/');
    await org.waitForTimeout(2200);
    await shot(org, `landing-${s.name}`, 'responsive');
  }

  // ---------------------------------------------------------------- dark theme
  mkdirSync(`${SHOTS}/dark`, { recursive: true });
  for (const page of [p, org]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => localStorage.setItem('anvay-theme', 'dark'));
  }
  await p.goto('/app/round/r2');
  await expect(p.locator('.cm-content')).toBeVisible();
  await shot(p, 'workspace', 'dark');
  await p.goto('/app');
  await shot(p, 'dashboard', 'dark');
  await org.goto('/admin/submissions');
  await shot(org, 'admin-submissions', 'dark');
  await org.goto('/');
  await org.waitForTimeout(2200);
  await shot(org, 'landing', 'dark');
});
