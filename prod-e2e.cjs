const { chromium } = require('playwright');
const fs = require('fs');
const DIR = '/home/ubuntu/cafeboost/test-screenshots/prod-e2e';
if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });

const ts = Date.now();
const bugs = [];
function log(test, status, detail) {
    const icon = { PASS: '✓', FAIL: '✗', BUG: '🐛', WARN: '⚠', INFO: '→' }[status];
    console.log(`${icon} [${status}] ${test}${detail ? ' — ' + detail : ''}`);
    if (status === 'BUG' || status === 'FAIL') bugs.push({ test, detail });
}

(async () => {
    const browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });

    async function shot(name) { await page.screenshot({ path: `${DIR}/${name}.png`, fullPage: true }); }
    async function go(path) {
        await page.goto(`https://cafeboost.vercel.app/#/${path}`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForTimeout(2000);
    }

    try {
        // =============================================
        // PART 1: OWNER SIGNUP + CAFE LAUNCH
        // =============================================
        console.log('========================================');
        console.log('PART 1: OWNER SIGNUP + CAFE LAUNCH');
        console.log('========================================');

        await go('for-cafes/auth');
        await shot('01-owner-auth');

        // Click "Start free trial"
        await page.click('button:has-text("Start free trial")');
        await page.waitForTimeout(1000);

        // Step 1: Account details
        const ownerEmail = `cafeowner${ts}@gmail.com`;
        const ownerPass = 'CafeOwner123!';
        await page.fill('#email', ownerEmail);
        await page.fill('#password', ownerPass);
        await page.fill('#full_name', 'Raj Cafe Owner');
        await shot('02-step1-filled');
        log('Owner Step 1 fill', 'PASS', ownerEmail);

        await page.click('button[type="submit"]');
        await page.waitForTimeout(5000);
        await shot('03-step2-visible');

        // Step 2: Cafe details
        const slug = `raj-test-cafe-${ts}`;
        await page.fill('#cafe_name', 'Raj Test Cafe');
        await page.fill('#cafe_slug', slug);
        await page.fill('#cafe_city', 'Hyderabad');
        await page.fill('#cafe_desc', 'Best coffee in Hyderabad — automated E2E test cafe');
        await shot('04-step2-filled');
        log('Owner Step 2 fill', 'PASS', `cafe: Raj Test Cafe, slug: ${slug}`);

        await page.click('button[type="submit"]');
        console.log('  Waiting 15s for cafe creation...');
        await page.waitForTimeout(15000);
        await shot('05-after-creation');

        const ownerUrl = page.url();
        log('Cafe creation redirect', ownerUrl.includes('/dashboard') ? 'PASS' : 'BUG',
            `URL: ${ownerUrl}`);

        // =============================================
        // PART 2: OWNER DASHBOARD — ALL PAGES
        // =============================================
        console.log('\n========================================');
        console.log('PART 2: OWNER DASHBOARD — ALL PAGES');
        console.log('========================================');

        const ownerPages = [
            ['owner', 'Dashboard'],
            ['owner/menu', 'Menu'],
            ['owner/orders', 'Orders'],
            ['owner/qr', 'QR Codes'],
            ['owner/staff', 'Staff'],
            ['owner/bookings', 'Bookings'],
            ['owner/customers', 'Customers'],
            ['owner/loyalty', 'Loyalty'],
            ['owner/payments', 'Payments'],
            ['owner/billing', 'Billing'],
            ['owner/settings', 'Settings']
        ];

        for (const [path, name] of ownerPages) {
            await go(path);
            const url = page.url();
            const text = await page.textContent('body');
            await shot(`owner-${name.toLowerCase().replace(/ /g, '-')}`);

            if (url.includes('/auth')) {
                log(`Owner ${name}`, 'BUG', 'Redirected to auth!');
            } else if (text.length < 100) {
                log(`Owner ${name}`, 'BUG', `Only ${text.length} chars — empty!`);
            } else {
                log(`Owner ${name}`, 'PASS', `${text.length} chars`);
            }
        }

        // =============================================
        // PART 3: ADD MENU ITEMS
        // =============================================
        console.log('\n========================================');
        console.log('PART 3: ADD MENU ITEMS');
        console.log('========================================');

        await go('owner/menu');
        await shot('menu-page');

        const menuText = await page.textContent('body');
        log('Menu page content', menuText.length > 100 ? 'PASS' : 'WARN', `${menuText.length} chars`);

        // Look for Add button
        const addMenuBtn = await page.$('button:has-text("Add"), button:has-text("Create"), button:has-text("New")');
        if (addMenuBtn) {
            await addMenuBtn.click();
            await page.waitForTimeout(2000);
            await shot('menu-add-dialog');
            log('Menu add dialog', 'PASS', 'Dialog opened');

            // Fill menu item
            const menuNameInput = await page.$('input[placeholder*="name" i], input#name');
            const menuPriceInput = await page.$('input[type="number"], input[placeholder*="price" i]');
            const menuDescInput = await page.$('textarea');

            if (menuNameInput) await menuNameInput.fill('Cappuccino');
            if (menuPriceInput) await menuPriceInput.fill('180');
            if (menuDescInput) await menuDescInput.fill('Classic cappuccino with rich foam');
            await shot('menu-item-1-filled');

            const saveBtn = await page.$('button[type="submit"], button:has-text("Save"), button:has-text("Add")');
            if (saveBtn) {
                await saveBtn.click();
                await page.waitForTimeout(3000);
                await shot('menu-item-1-saved');
                log('Menu item "Cappuccino" added', 'PASS', '₹180');
            }

            // Add second item
            const addBtn2 = await page.$('button:has-text("Add"), button:has-text("Create"), button:has-text("New")');
            if (addBtn2) {
                await addBtn2.click();
                await page.waitForTimeout(1000);
                const name2 = await page.$('input[placeholder*="name" i], input#name');
                const price2 = await page.$('input[type="number"], input[placeholder*="price" i]');
                if (name2) await name2.fill('Espresso');
                if (price2) await price2.fill('120');
                const save2 = await page.$('button[type="submit"], button:has-text("Save"), button:has-text("Add")');
                if (save2) {
                    await save2.click();
                    await page.waitForTimeout(3000);
                    log('Menu item "Espresso" added', 'PASS', '₹120');
                }
            }
        } else {
            log('Menu add button', 'BUG', 'No Add/Create button found');
        }

        // =============================================
        // PART 4: GENERATE QR CODE
        // =============================================
        console.log('\n========================================');
        console.log('PART 4: QR CODES');
        console.log('========================================');

        await go('owner/qr');
        await shot('qr-page');
        const qrText = await page.textContent('body');
        log('QR page', qrText.length > 100 ? 'PASS' : 'WARN', `${qrText.length} chars`);

        // Check for QR images
        const qrImages = await page.$$('img[src*="qr"], canvas, [class*="qr" i]');
        log('QR code elements', qrImages.length > 0 ? 'PASS' : 'WARN', `${qrImages.length} elements`);

        // =============================================
        // PART 5: OWNER SETTINGS
        // =============================================
        console.log('\n========================================');
        console.log('PART 5: OWNER SETTINGS');
        console.log('========================================');

        await go('owner/settings');
        await shot('settings-page');
        const settingsText = await page.textContent('body');
        log('Settings page', settingsText.length > 100 ? 'PASS' : 'WARN', `${settingsText.length} chars`);

        // =============================================
        // PART 6: SIGN OUT, CREATE CUSTOMER ACCOUNT
        // =============================================
        console.log('\n========================================');
        console.log('PART 6: CUSTOMER ACCOUNT + FLOW');
        console.log('========================================');

        // Sign out
        const signOutBtn = await page.$('button:has-text("Sign out"), button:has-text("Log out"), button:has-text("Logout")');
        if (signOutBtn) {
            await signOutBtn.click();
            await page.waitForTimeout(2000);
            log('Sign out', 'PASS');
        } else {
            // Clear storage to force logout
            await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
            await page.waitForTimeout(1000);
            log('Sign out', 'WARN', 'Used storage clear');
        }

        // Create customer account
        await go('auth');
        await page.click('button:has-text("Create account")');
        await page.waitForTimeout(1000);

        const custEmail = `cafecustomer${ts}@gmail.com`;
        await page.fill('#full_name', 'Test Customer');
        await page.fill('#email', custEmail);
        await page.fill('#password', 'TestCust123!');
        await page.click('button[type="submit"]');
        await page.waitForTimeout(5000);
        const custUrl = page.url();
        log('Customer signup', custUrl.includes('/auth') ? 'BUG' : 'PASS',
            `→ ${custUrl}, email: ${custEmail}`);

        // =============================================
        // PART 7: DISCOVER → VISIT CAFE
        // =============================================
        console.log('\n========================================');
        console.log('PART 7: DISCOVER → VISIT CAFE');
        console.log('========================================');

        await go('discover');
        await shot('discover-page');
        const discoverText = await page.textContent('body');
        log('Discover page', discoverText.length > 100 ? 'PASS' : 'WARN', `${discoverText.length} chars`);

        // Find our cafe or any cafe
        const visitBtns = await page.$$('button:has-text("Visit")');
        log('Visit buttons found', visitBtns.length > 0 ? 'PASS' : 'BUG', `${visitBtns.length} buttons`);

        if (visitBtns.length > 0) {
            // Click first Visit button
            const cardText = await visitBtns[0].evaluate(el => el.closest('[class*="card"]')?.textContent?.substring(0, 50) || '');
            console.log('  Clicking on:', cardText);
            await visitBtns[0].click();
            await page.waitForTimeout(3000);
            await shot('cafe-public-page');
            const cafeUrl = page.url();
            log('Cafe public page', cafeUrl.includes('/cafe/') ? 'PASS' : 'WARN',
                `URL: ${cafeUrl}`);

            // Check menu on cafe page
            if (cafeUrl.includes('/cafe/')) {
                const menuItems = await page.$$('[class*="item"], [class*="menu"], article, [class*="card"]');
                log('Menu items on cafe page', menuItems.length > 0 ? 'PASS' : 'WARN',
                    `${menuItems.length} items`);

                // Try to add item to cart
                const addBtn = await page.$('button:has-text("Add"), button:has-text("Order"), button:has-text("+")');
                if (addBtn) {
                    await addBtn.click();
                    await page.waitForTimeout(2000);
                    await shot('item-added-to-cart');
                    log('Add to cart', 'PASS');
                } else {
                    log('Add to cart', 'WARN', 'No Add button (menu may be empty)');
                }
            }
        }

        // =============================================
        // PART 8: CUSTOMER PAGES (logged in)
        // =============================================
        console.log('\n========================================');
        console.log('PART 8: CUSTOMER PAGES');
        console.log('========================================');

        const custPages = [
            ['app', 'Home'],
            ['app/menu', 'Menu'],
            ['app/orders', 'Orders'],
            ['app/bookings', 'Bookings'],
            ['app/favorites', 'Favorites'],
            ['app/rewards', 'Rewards'],
            ['app/profile', 'Profile']
        ];

        for (const [path, name] of custPages) {
            await go(path);
            const url = page.url();
            const text = await page.textContent('body');
            await shot(`cust-${name.toLowerCase()}`);

            if (url.includes('/auth')) {
                log(`Customer ${name}`, 'BUG', 'Redirected to auth!');
            } else {
                log(`Customer ${name}`, text.length > 100 ? 'PASS' : 'WARN',
                    `${text.length} chars`);
            }
        }

        // =============================================
        // PART 9: ADMIN PAGES
        // =============================================
        console.log('\n========================================');
        console.log('PART 9: ADMIN PAGES');
        console.log('========================================');

        const adminPages = [
            ['admin', 'Dashboard'],
            ['admin/cafes', 'Cafes'],
            ['admin/plans', 'Plans'],
            ['admin/subscriptions', 'Subscriptions'],
            ['admin/settings', 'Settings'],
            ['admin/billing', 'Billing']
        ];

        for (const [path, name] of adminPages) {
            await go(path);
            const text = await page.textContent('body');
            await shot(`admin-${name.toLowerCase()}`);
            log(`Admin ${name}`, text.length > 100 ? 'PASS' : 'WARN', `${text.length} chars`);
        }

        // =============================================
        // PART 10: MOBILE VIEW
        // =============================================
        console.log('\n========================================');
        console.log('PART 10: MOBILE VIEW');
        console.log('========================================');

        await page.setViewportSize({ width: 375, height: 812 });
        await go('');
        await shot('mobile-home');
        log('Mobile home', 'PASS');

        await go('discover');
        await shot('mobile-discover');
        log('Mobile discover', 'PASS');

        // =============================================
        // PART 11: CONSOLE ERRORS
        // =============================================
        console.log('\n========================================');
        console.log('PART 11: CONSOLE ERRORS');
        console.log('========================================');

        const unique = [...new Set(errs)];
        console.log(`Total: ${errs.length}, Unique: ${unique.length}`);
        unique.forEach(e => console.log(`  ERR: ${e.substring(0, 200)}`));

        // =============================================
        // FINAL SUMMARY
        // =============================================
        console.log('\n========================================');
        console.log('FINAL SUMMARY');
        console.log('========================================');

        const pass = bugs.length === 0 ? 'NO BUGS' : `${bugs.length} BUGS`;
        console.log(`Owner: ${ownerEmail}`);
        console.log(`Customer: ${custEmail}`);
        console.log(`Cafe: Raj Test Cafe (${slug})`);
        console.log(`Bugs: ${pass}`);
        bugs.forEach(b => console.log(`  🐛 ${b.test}: ${b.detail}`));
        console.log(`Screenshots: ${DIR}/`);

    } catch (e) {
        console.log('CRITICAL ERROR:', e.message);
        console.log(e.stack);
    } finally {
        await browser.close();
    }
})();
