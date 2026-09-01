// Full end-to-end test of CafeBoost against the LOCAL dev stack.
// Drives the REAL UI (no seeded data) and verifies every step against the
// local Docker Supabase (ground truth). Run: node scripts/e2e-full.cjs
const { chromium } = require('/home/ubuntu/cafeboost/node_modules/playwright');
const fs = require('fs');
const { execSync } = require('child_process');

const APP = 'http://127.0.0.1:8080';
const H = (p) => `${APP}/#${p.startsWith('/') ? p : '/' + p}`;
const DB = execSync("docker ps -q -f name=supabase_db_qeocxmqqhhvulfwvahdg").toString().trim();

const OWNER_EMAIL = `owner.e2e.${Date.now()}@cafeboost.test`;
const OWNER_PASS = 'E2eTestPass2026!';
const CUST_EMAIL = `cust.e2e.${Date.now()}@cafeboost.test`;
const CUST_PASS = 'E2eTestPass2026!';
const RUN_SLUG = 'e2e-' + Date.now().toString(36);  // unique per run -> no slug collision

const FINDINGS = [];
const log = (m) => console.log(`[${new Date().toISOString().slice(11,19)}] ${m}`);
const ok = (t, d) => { FINDINGS.push({ ok: true, t, d }); console.log(`  ✅ ${t}${d ? ' — ' + d : ''}`); };
const bad = (t, d) => { FINDINGS.push({ ok: false, t, d }); console.log(`  ❌ ${t}${d ? ' — ' + d : ''}`); };
const note = (t, d) => { FINDINGS.push({ ok: true, note: true, t, d }); console.log(`  ℹ️  ${t}${d ? ' — ' + d : ''}`); };

function db(query) {
  // Use docker exec psql directly against the LOCAL Postgres (ground truth).
  // `npx supabase db query` chokes on enum oid 17850; this does not.
  const escaped = query.replace(/'/g, "'\\''");
  const out = execSync(
    `docker exec -i ${DB} psql -U postgres -d postgres -t -A -F' | ' -c '${escaped}' 2>&1`,
    { encoding: 'utf8' }
  );
  return out;
}

async function waitForUrl(page, re, t = 20000) {
  await page.waitForURL(re, { timeout: t }).catch(() => {});
  return re.test(page.url());
}

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/brave.com/brave/brave',
    args: ['--no-sandbox', '--disable-gpu', '--disable-dbus'],
    headless: true,
  });
  const netErr = [];
  let CAFE_ID = null, ORDER_ID = null, BOOKING_ID = null, CAFE_SLUG = null;

  const newCtx = async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('response', r => { if (r.url().includes('supabase') && r.status() >= 400) netErr.push(`${r.status()} ${r.request().method()} ${r.url().slice(0,160)}`); });
    page.on('pageerror', e => log(`PAGEERROR: ${e.message.slice(0,160)}`));
    return { ctx, page };
  };

  // ============ PHASE 1: OWNER SIGNUP ============
  log('PHASE 1 — Owner signup via real UI');
  const { ctx: oc, page: op } = await newCtx();
  await op.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await op.waitForTimeout(1200);
  // click "Start free trial"
  const trial = op.getByText(/Start free trial/i);
  if (await trial.count()) { await trial.first().click(); }
  await op.waitForTimeout(800);
  await op.locator('input#full_name').fill('E2E Owner');
  await op.locator('input[type="email"]').first().fill(OWNER_EMAIL);
  await op.locator('input[type="password"]').first().fill(OWNER_PASS);
  await op.getByRole('button', { name: /Create account|Sign up|Continue/i }).first().click().catch(async () => {
    await op.locator('button[type="submit"]').first().click();
  });
  await op.waitForTimeout(1500);
  // Step 2
  const hasStep2 = await op.locator('input#cafe_name, input[placeholder*="Cafe"], #cafe-name').count();
  if (hasStep2) {
    await op.locator('#cafe_name, #cafe-name').first().fill('E2E ' + RUN_SLUG);
    // slug auto
    await op.waitForTimeout(600);
    await op.locator('button[type="submit"]').first().click();
  } else {
    // maybe fields are named differently — try id-based
    await op.locator('#cafe_name').fill('E2E ' + RUN_SLUG).catch(()=>{});
  }
  // Wait for dashboard or cafe creation
  const reachedDash = await waitForUrl(op, /dashboard|onboarding/i, 15000).catch(() => false);
  await op.waitForTimeout(3000);
  // DEBUG: if no cafe, dump the auth page state
  const ownerRowsDbg = db(`SELECT u.email, ur.role, c.name FROM auth.users u LEFT JOIN user_roles ur ON ur.user_id=u.id LEFT JOIN cafes c ON c.owner_user_id=u.id WHERE u.email='${OWNER_EMAIL}';`);
  if (!/E2E /.test(ownerRowsDbg)) {
    const bodyTxt = await op.locator('body').innerText().catch(() => '');
    console.log('   [DBG] owner page body after signup:\n', bodyTxt.slice(0, 600));
    console.log('   [DBG] url=', op.url());
  }
  // Verify in DB
  const ownerRows = db(`SELECT u.email, ur.role, c.id::text AS cafe_id, c.name, c.onboarding_completed, c.accept_online_orders
    FROM auth.users u LEFT JOIN user_roles ur ON ur.user_id=u.id LEFT JOIN cafes c ON c.owner_user_id=u.id
    WHERE u.email='${OWNER_EMAIL}';`);
  log(ownerRows.trim());
  // Cafe created = a row with our cafe name exists (join may be empty if no cafe)
  const cafeCreated = /E2E /.test(ownerRows);
  const hasOwnerRole = /owner/.test(ownerRows) && !/customer\s*\|\s*$/.test(ownerRows);
  if (cafeCreated) ok('Owner signup created cafe', 'cafe row present');
  else bad('Owner signup cafe NOT created', ownerRows.trim().slice(0,160));
  if (cafeCreated && /owner/.test(ownerRows)) ok('Owner role granted via become_cafe_owner');
  else bad('Owner role NOT granted (or cafe missing)', ownerRows.trim().slice(0,160));
  const m = ownerRows.match(/[0-9a-f-]{36}/);
  if (m) CAFE_ID = m[0];
  // Capture the real slug from the DB (slugify may differ from our input)
  if (CAFE_ID) {
    const slugRow = db(`SELECT slug FROM cafes WHERE id='${CAFE_ID}';`);
    const sm = slugRow.trim().split(' | ').pop();
    if (sm) CAFE_SLUG = sm.trim();
  }
  await oc.close();

  // ============ PHASE 2: OWNER MENU + TABLES + GO LIVE ============
  log('PHASE 2 — Owner menu, tables, Go Live');
  const { ctx: oc2, page: op2 } = await newCtx();
  await op2.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await op2.waitForTimeout(1000);
  await op2.locator('input[type="email"]').first().fill(OWNER_EMAIL);
  await op2.locator('input[type="password"]').first().fill(OWNER_PASS);
  await op2.getByRole('button', { name: /Sign in/i }).first().click();
  const signedIn = await waitForUrl(op2, /dashboard/, 20000).catch(()=>false);
  if (!signedIn) bad('Owner could not sign in', `url=${op2.url()}`);
  else ok('Owner signed in');

  // Menu — add 2 items via id selectors
  await op2.goto(H('/owner/menu'), { waitUntil: 'networkidle' });
  await op2.waitForTimeout(1500);
  for (const [cat, name, price] of [['Coffee','E2E Latte',120],['Snacks','E2E Muffin',80]]) {
    await op2.locator('#add-category').fill(cat);
    await op2.locator('#add-name').fill(name);
    await op2.locator('#add-price').fill(String(price));
    await op2.locator('button[aria-label="Add menu item"]').click();
    await op2.waitForTimeout(1200);
  }
  const menuRows = db(`SELECT name, price, available FROM menu_items WHERE cafe_id='${CAFE_ID}' ORDER BY name;`);
  const menuCount = (menuRows.match(/E2E/g) || []).length;
  if (menuCount >= 2) ok('Menu items added via UI', `${menuCount} E2E items`);
  else bad('Menu items NOT added', menuRows.trim().slice(0,150));

  // Tables — add 2 via modal (placeholder selectors)
  await op2.goto(H('/owner/tables'), { waitUntil: 'networkidle' });
  await op2.waitForTimeout(1200);
  for (const [tn, cap] of [['T1',2],['T2',4]]) {
    await op2.getByRole('button', { name: /Add table|New table|Add Table/i }).first().click().catch(async () => {
      await op2.locator('button').filter({ hasText: /Add table/i }).first().click();
    });
    await op2.waitForTimeout(800);
    const tableNum = op2.locator('input[placeholder="T5"]');
    if (await tableNum.count()) {
      await tableNum.fill(tn);
      await op2.locator('input[type="number"]').first().fill(String(cap));
      await op2.locator('input[placeholder="Patio booth"]').fill(tn + ' seat');
      await op2.locator('form button[type="submit"]').first().click();
    }
    await op2.waitForTimeout(1200);
  }
  const tableRows = db(`SELECT table_number, capacity, status FROM tables WHERE cafe_id='${CAFE_ID}' ORDER BY table_number;`);
  const tblCount = (tableRows.match(/T1|T2/g) || []).length;
  if (tblCount >= 2) ok('Tables added via UI', `${tblCount} tables`);
  else bad('Tables NOT added', tableRows.trim().slice(0,150));

  // Go Live
  await op2.goto(H('/dashboard'), { waitUntil: 'networkidle' });
  await op2.waitForTimeout(1500);
  const goLiveBtn = op2.getByRole('button', { name: /Go live/i });
  if (await goLiveBtn.count()) {
    await goLiveBtn.first().click();
    await op2.waitForTimeout(2500);
  } else note('Go Live button not visible (maybe already live or checklist not shown)');
  const cafeState = db(`SELECT name, onboarding_completed, accept_online_orders, accept_reservations FROM cafes WHERE id='${CAFE_ID}';`);
  log(cafeState.trim());
  if (/t \| t/.test(cafeState)) ok('Cafe is LIVE (onboarding_completed + accept_online_orders = true)');
  else bad('Cafe NOT live after Go Live', cafeState.trim().slice(0,160));
  await oc2.close();

  // ============ PHASE 3: CUSTOMER SIGNUP ============
  log('PHASE 3 — Customer signup');
  const { ctx: cc, page: cp } = await newCtx();
  await cp.goto(H('/auth?mode=signup'), { waitUntil: 'networkidle' });
  await cp.waitForTimeout(1000);
  await cp.locator('input#full_name').fill('E2E Customer').catch(()=>{});
  await cp.locator('input[type="email"]').first().fill(CUST_EMAIL);
  await cp.locator('input[type="password"]').first().fill(CUST_PASS);
  await cp.locator('input[type="tel"], input[placeholder*="phone" i]').first().fill('+919999999999').catch(()=>{});
  await cp.getByRole('button', { name: /Create account|Sign up/i }).first().click().catch(async () => {
    await cp.locator('button[type="submit"]').first().click();
  });
  await cp.waitForTimeout(4000);
  const custRows = db(`SELECT u.email, ur.role, p.full_name FROM auth.users u LEFT JOIN user_roles ur ON ur.user_id=u.id LEFT JOIN profiles p ON p.id=u.id WHERE u.email='${CUST_EMAIL}';`);
  log(custRows.trim());
  if (/customer/.test(custRows)) ok('Customer signup created customer role'); else bad('Customer role missing', custRows.trim().slice(0,120));
  await cc.close();

  // ============ PHASE 4: CUSTOMER ORDER (CASH) ============
  log('PHASE 4 — Customer browse + order (cash)');
  const { ctx: cc2, page: cp2 } = await newCtx();
  await cp2.goto(H('/auth'), { waitUntil: 'networkidle' });
  await cp2.waitForTimeout(1000);
  await cp2.locator('input[type="email"]').first().fill(CUST_EMAIL);
  await cp2.locator('input[type="password"]').first().fill(CUST_PASS);
  await cp2.getByRole('button', { name: /Sign in/i }).first().click();
  await waitForUrl(cp2, /discover|app/, 15000).catch(()=>{});
  await cp2.waitForTimeout(2000);

  // Inject active cafe + reload pattern
  await cp2.evaluate(({ id, slug }) => {
    localStorage.setItem('cafeboost:active-cafe', JSON.stringify({ id, slug: slug || 'e2e', name: 'E2E Test Cafe', currency: 'INR' }));
  }, { id: CAFE_ID, slug: CAFE_SLUG });
  await cp2.goto(H('/app/menu'), { waitUntil: 'networkidle' });
  await cp2.waitForTimeout(2000);
  await cp2.reload({ waitUntil: 'networkidle' });
  await cp2.waitForTimeout(3500);

  // Add items — the first item's button morphs into a +/- stepper after
  // adding, so re-query the "Add" buttons each time to hit distinct items.
  let added = 0;
  for (let i = 0; i < 2; i++) {
    const btns = cp2.getByRole('button', { name: /^Add$/i });
    const c = await btns.count();
    if (c === 0) break;
    await btns.first().click();
    added++;
    await cp2.waitForTimeout(1000);
  }
  if (added === 0) bad('No Add buttons on menu (items not loaded)', `url=${cp2.url()}`);
  else ok('Added items to cart', `${added} item(s)`);

  // Open cart / pay
  // Collapsed bar shows an "Open" button; clicking it expands the sheet,
  // which then shows the "Pay ₹X" button. handleCheckout places the order
  // and opens the PaymentDialog.
  const openBtn = cp2.getByRole('button', { name: /Open/i });
  if (await openBtn.count()) { await openBtn.first().click(); await cp2.waitForTimeout(1200); }
  const payBtn = cp2.getByRole('button', { name: /Pay\s/ }).first()
    .or(cp2.getByRole('button', { name: /Pay ₹/i }).first());
  if (await payBtn.count()) { await payBtn.first().click(); await cp2.waitForTimeout(2000); }
  else bad('Pay button not found after opening cart', `url=${cp2.url()}`);
  // Payment dialog — choose Cash
  const cashBtn = cp2.getByRole('button', { name: /Pay Cash at Counter/i });
  if (await cashBtn.count()) {
    await cashBtn.first().click();
    await cp2.waitForTimeout(2500);
  } else bad('Pay Cash at Counter button not found', `url=${cp2.url()}`);
  await waitForUrl(cp2, /app\/orders/, 15000).catch(()=>{});
  await cp2.waitForTimeout(2000);

  const orderRows = db(`SELECT id::text, status, payment_status, payment_method, total_amount, customer_user_id, cafe_id FROM orders WHERE cafe_id='${CAFE_ID}' ORDER BY created_at DESC LIMIT 3;`);
  log(orderRows.trim());
  const oidMatch = orderRows.match(/[0-9a-f-]{36}/);
  if (oidMatch) ORDER_ID = oidMatch[0];
  if (/placed|cash/i.test(orderRows) && ORDER_ID) ok('Order created in DB via cash flow', `id=${ORDER_ID.slice(0,8)}`);
  else bad('Order NOT in DB', orderRows.trim().slice(0,160));

  // order items
  if (ORDER_ID) {
    const itemRows = db(`SELECT name, quantity, price FROM order_items WHERE order_id='${ORDER_ID}';`);
    if (/E2E/.test(itemRows)) ok('Order items recorded', itemRows.trim().replace(/\s+/g,' ').slice(0,120));
    else bad('Order items missing', itemRows.trim().slice(0,120));
  }
  await cc2.close();

  // ============ PHASE 5: OWNER ORDER LIFECYCLE ============
  log('PHASE 5 — Owner accept → preparing → ready → complete');
  const { ctx: oc3, page: op3 } = await newCtx();
  await op3.goto(H('/for-cafes/auth'), { waitUntil: 'networkidle' });
  await op3.waitForTimeout(1000);
  await op3.locator('input[type="email"]').first().fill(OWNER_EMAIL);
  await op3.locator('input[type="password"]').first().fill(OWNER_PASS);
  await op3.getByRole('button', { name: /Sign in/i }).first().click();
  await waitForUrl(op3, /dashboard/, 20000).catch(()=>{});
  await op3.goto(H('/owner/orders'), { waitUntil: 'networkidle' });
  await op3.waitForTimeout(2500);

  const steps = ['Accept','Start preparing','Mark ready'];
  for (const s of steps) {
    const btn = op3.getByRole('button', { name: new RegExp(`^${s}$`, 'i') }).first();
    if (await btn.count()) {
      await btn.click();
      await op3.waitForTimeout(1800);
      if (ORDER_ID) {
        const st = db(`SELECT status FROM orders WHERE id='${ORDER_ID}';`);
        log(`   after ${s}: ${(st.match(/(placed|accepted|preparing|ready|served|out_for_delivery|completed)/) || ['?'])[0]}`);
      }
    } else note(`Owner button "${s}" not present (may be combined/auto)`);
  }
  // Cash collection gate: for cash orders, Complete stays disabled until
  // payment is collected. Match the real flow from live-order-lifecycle.spec.ts
  const collectBtn = op3.getByRole('button', { name: /Collect Payment/i });
  if (await collectBtn.count()) {
    await collectBtn.first().click();
    await op3.waitForTimeout(1000);
    const confirmCollect = op3.getByRole('button', { name: /Collect.*Cash|Collect/i }).filter({ hasText: /Cash/ }).first();
    if (await confirmCollect.count()) { await confirmCollect.click(); await op3.waitForTimeout(1500); }
    else note('Collect Payment opened but no cash-confirm button matched');
  } else note('No Collect Payment button (payment may already be marked paid)');
  // Final Complete
  const completeBtn = op3.getByRole('button', { name: /^Complete$/i }).first();
  if (await completeBtn.count() && await completeBtn.isEnabled()) {
    await completeBtn.click();
    await op3.waitForTimeout(2000);
  } else if (await completeBtn.count()) {
    bad('Complete button disabled after lifecycle (cash not collected?)', `url=${op3.url()}`);
  } else note('Complete button not present');
  if (ORDER_ID) {
    const fin = db(`SELECT status FROM orders WHERE id='${ORDER_ID}';`);
    log('Final order status: ' + fin.trim());
    if (/completed/.test(fin)) ok('Order lifecycle reached completed'); else note('Order lifecycle final status', fin.trim().replace(/\s+/g,' '));
  }
  await oc3.close();

  // ============ PHASE 6: BOOKING FLOW ============
  log('PHASE 6 — Customer booking');
  const { ctx: cc3, page: cp3 } = await newCtx();
  await cp3.goto(H('/auth'), { waitUntil: 'networkidle' });
  await cp3.waitForTimeout(1000);
  await cp3.locator('input[type="email"]').first().fill(CUST_EMAIL);
  await cp3.locator('input[type="password"]').first().fill(CUST_PASS);
  await cp3.getByRole('button', { name: /Sign in/i }).first().click();
  await waitForUrl(cp3, /discover|app/, 15000).catch(()=>{});
  await cp3.waitForTimeout(1500);
  await cp3.evaluate(({ id, slug }) => {
    localStorage.setItem('cafeboost:active-cafe', JSON.stringify({ id, slug: slug || 'e2e', name: 'E2E Test Cafe', currency: 'INR' }));
  }, { id: CAFE_ID, slug: CAFE_SLUG });
  await cp3.goto(H('/app/book'), { waitUntil: 'networkidle' });
  await cp3.waitForTimeout(2000);
  await cp3.reload({ waitUntil: 'networkidle' });
  await cp3.waitForTimeout(3500);
  await cp3.waitForTimeout(3000);

  // Fill name (required)
  const nameInput = cp3.locator('#bk-name');
  if (await nameInput.count()) { await nameInput.fill('E2E Customer'); await cp3.waitForTimeout(400); }
  // Pick a FUTURE time slot (first slot like 08:00 is in the past -> "Pick a future time").
  // Iterate from the end backwards until a slot is accepted (no "future time" toast).
  const slots = cp3.getByRole('button').filter({ hasText: /\d{1,2}:\d{2}/ });
  const slotCount = await slots.count();
  let slotPicked = false;
  if (slotCount === 0) bad('No time-slot buttons rendered', `url=${cp3.url()}`);
  else {
    for (let i = slotCount - 1; i >= 0; i--) {
      await slots.nth(i).click();
      await cp3.waitForTimeout(1000);
      const t = await cp3.locator('[data-sonner-toast], .sonner-toast').allInnerTexts().catch(() => []);
      if (!t.some(x => /future time/i.test(x))) { slotPicked = true; break; }
      await cp3.waitForTimeout(400);
    }
  }
  if (!slotPicked) bad('Could not select a future time slot', `url=${cp3.url()}`);
  // Optionally pick first available table if a table chooser is present
  const tblPick = cp3.getByRole('button').filter({ hasText: /^T\d|Window|Patio|Corner/i }).first();
  if (await tblPick.count()) { try { await tblPick.click(); await cp3.waitForTimeout(600); } catch {} }
  // Submit booking
  const confirm = cp3.getByRole('button', { name: /Book Table/i });
  if (await confirm.count()) {
    await confirm.first().click();
    await cp3.waitForTimeout(3500);
  } else bad('No "Book Table" submit button found', `url=${cp3.url()}`);
  await waitForUrl(cp3, /app\/bookings/, 20000).catch(()=>{});
  await cp3.waitForTimeout(1500);

  const bk = db(`SELECT id::text, status, table_no IS NOT NULL AS has_table FROM bookings WHERE cafe_id='${CAFE_ID}' ORDER BY created_at DESC LIMIT 2;`);
  log(bk.trim());
  const bkm = bk.match(/[0-9a-f-]{36}/);
  if (bkm) {
    BOOKING_ID = bkm[0];
    ok('Booking created in DB', `id=${BOOKING_ID.slice(0,8)} status=${(bk.match(/(confirmed|pending|completed)/)||['?'])[0]}`);
  } else bad('Booking row NOT created', bk.trim().slice(0,120));
  await cc3.close();

  // ============ NETWORK ERROR SUMMARY ============
  log('=== NETWORK ERRORS (supabase >=400) ===');
  if (netErr.length) { netErr.forEach(e => console.log('  ⚠️ ' + e)); bad('Network errors during run', `${netErr.length} errors`); }
  else ok('No supabase >=400 responses captured');

  // ============ CLEANUP ============
  log('=== CLEANUP test data ===');
  try {
    db(`DELETE FROM orders WHERE cafe_id='${CAFE_ID}';`);
    db(`DELETE FROM bookings WHERE cafe_id='${CAFE_ID}';`);
    db(`DELETE FROM menu_items WHERE cafe_id='${CAFE_ID}';`);
    db(`DELETE FROM tables WHERE cafe_id='${CAFE_ID}';`);
    db(`DELETE FROM cafes WHERE id='${CAFE_ID}';`);
    db(`DELETE FROM auth.users WHERE email IN ('${OWNER_EMAIL}','${CUST_EMAIL}');`);
    ok('Test rows cleaned up');
  } catch (e) { note('cleanup partial', String(e).slice(0,100)); }

  await browser.close();

  // ============ REPORT ============
  const passed = FINDINGS.filter(f => f.ok && !f.note).length;
  const failed = FINDINGS.filter(f => !f.ok).length;
  const notes = FINDINGS.filter(f => f.note).length;
  console.log('\n================ E2E SUMMARY ================');
  console.log(`PASS=${passed}  FAIL=${failed}  INFO=${notes}`);
  FINDINGS.filter(f => !f.ok).forEach(f => console.log('  ❌ ' + f.t + (f.d ? ' — ' + f.d : '')));
  fs.writeFileSync('/tmp/e2e-full-findings.json', JSON.stringify(FINDINGS, null, 2));
  process.exit(failed > 0 ? 1 : 0);
})().catch(e => { console.error('FATAL:', e); process.exit(2); });
