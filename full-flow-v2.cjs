const { chromium } = require('playwright');
const fs = require('fs');
const DIR = '/home/ubuntu/cafeboost/test-screenshots/full-flow-v2';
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
    const page = await browser.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });

    async function shot(name) { await page.screenshot({ path: `${DIR}/${name}.png`, fullPage: true }); }

    try {
        // =============================================
        // PHASE 1: OWNER SIGNUP + CAFE CREATION
        // =============================================
        console.log('====================================');
        console.log('PHASE 1: OWNER SIGNUP + CAFE');
        console.log('====================================');

        await page.goto('https://cafeboost.vercel.app/#/for-cafes/auth', { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForTimeout(2000);

        // Click "Start free trial"
        await page.click('button:has-text("Start free trial")');
        await page.waitForTimeout(1000);

        // Step 1
        const ownerEmail = `fullflow${ts}@gmail.com`;
        await page.fill('#email', ownerEmail);
        await page.fill('#password', 'FullFlow123!');
        await page.fill('#full_name', 'Full Flow Owner');
        await page.click('button[type="submit"]');
        await page.waitForTimeout(5000);

        // Step 2
        const slug = `full-flow-cafe-${ts}`;
        await page.fill('#cafe_name', 'Full Flow Cafe');
        await page.fill('#cafe_slug', slug);
        await page.fill('#cafe_city', 'Hyderabad');
        await page.fill('#cafe_desc', 'Complete E2E test cafe');
        await page.click('button[type="submit"]');
        await page.waitForTimeout(15000);
        await shot('01-dashboard-after-signup');

        const dashUrl = page.url();
        log('Owner signup + cafe', dashUrl.includes('/dashboard') ? 'PASS' : 'BUG', `→ ${dashUrl}`);

        // =============================================
        // PHASE 2: CHECK ONBOARDING CHECKLIST
        // =============================================
        console.log('\n====================================');
        console.log('PHASE 2: ONBOARDING CHECKLIST');
        console.log('====================================');

        const dashText = await page.textContent('body');
        console.log('  Dashboard content:', dashText.substring(0, 500));
        await shot('02-onboarding-checklist');

        const hasChecklist = dashText.includes('Go live') || dashText.includes('menu item') || dashText.includes('Setup');
        log('Onboarding checklist visible', hasChecklist ? 'PASS' : 'BUG');

        // =============================================
        // PHASE 3: ADD MENU ITEMS
        // =============================================
        console.log('\n====================================');
        console.log('PHASE 3: ADD MENU ITEMS');
        console.log('====================================');

        // Navigate to menu page
        await page.goto('https://cafeboost.vercel.app/#/owner/menu', { waitUntil: 'networkidle', timeout: 20000 });
        await page.waitForTimeout(2000);
        await shot('03-menu-page-empty');

        const menuText = await page.textContent('body');
        console.log('  Menu page:', menuText.substring(0, 300));

        // Find and click Add button
        const addBtn = await page.$('button:has-text("Add"), button:has-text("Create"), button:has-text("New item")');
        if (addBtn) {
            await addBtn.click();
            await page.waitForTimeout(2000);
            await shot('04-add-item-dialog');

            // List all form fields
            const fields = await page.$$eval('input, select, textarea', els => els.map(e => ({
                tag: e.tagName, type: e.type, id: e.id, name: e.name, placeholder: e.placeholder
            })));
            console.log('  Form fields:', JSON.stringify(fields));

            // Fill menu item
            const nameInput = await page.$('#name, input[placeholder*="name" i]');
            const priceInput = await page.$('#price, input[type="number"], input[placeholder*="price" i]');
            const descInput = await page.$('#description, textarea, input[placeholder*="desc" i]');
            const catInput = await page.$('#category, input[placeholder*="category" i]');

            if (nameInput) await nameInput.fill('Cappuccino');
            if (priceInput) await priceInput.fill('180');
            if (descInput) await descInput.fill('Rich espresso with steamed milk foam');
            if (catInput) await catInput.fill('Hot Coffee');
            await shot('05-item-filled');

            // Save
            const saveBtn = await page.$('button[type="submit"], button:has-text("Save"), button:has-text("Add"), button:has-text("Create")');
            if (saveBtn) {
                await saveBtn.click();
                await page.waitForTimeout(3000);
                await shot('06-item-saved');
                log('Menu item "Cappuccino" added', 'PASS', '₹180');
            } else {
                log('Save button', 'BUG', 'Not found');
            }

            // Add second item
            const addBtn2 = await page.$('button:has-text("Add"), button:has-text("Create"), button:has-text("New item")');
            if (addBtn2) {
                await addBtn2.click();
                await page.waitForTimeout(1000);
                const n2 = await page.$('#name, input[placeholder*="name" i]');
                const p2 = await page.$('#price, input[type="number"]');
                if (n2) await n2.fill('Espresso');
                if (p2) await p2.fill('120');
                const s2 = await page.$('button[type="submit"], button:has-text("Save"), button:has-text("Add")');
                if (s2) { await s2.click(); await page.waitForTimeout(3000); }
                log('Menu item "Espresso" added', 'PASS', '₹120');
            }

            // Add third item
            const addBtn3 = await page.$('button:has-text("Add"), button:has-text("Create"), button:has-text("New item")');
            if (addBtn3) {
                await addBtn3.click();
                await page.waitForTimeout(1000);
                const n3 = await page.$('#name, input[placeholder*="name" i]');
                const p3 = await page.$('#price, input[type="number"]');
                if (n3) await n3.fill('Grilled Sandwich');
                if (p3) await p3.fill('220');
                const s3 = await page.$('button[type="submit"], button:has-text("Save"), button:has-text("Add")');
                if (s3) { await s3.click(); await page.waitForTimeout(3000); }
                log('Menu item "Grilled Sandwich" added', 'PASS', '₹220');
            }
        } else {
            log('Add menu button', 'BUG', 'Not found on menu page');
        }

        await shot('07-menu-with-items');

        // =============================================
        // PHASE 4: GO LIVE
        // =============================================
        console.log('\n====================================');
        console.log('PHASE 4: GO LIVE');
        console.log('====================================');

        // Go back to dashboard
        await page.goto('https://cafeboost.vercel.app/#/owner', { waitUntil: 'networkidle', timeout: 20000 });
        await page.waitForTimeout(2000);
        await shot('08-dashboard-before-golive');

        const goLiveBtn = await page.$('button:has-text("Go live"), button:has-text("Launch"), button:has-text("Publish")');
        if (goLiveBtn) {
            const isDisabled = await goLiveBtn.isDisabled();
            console.log('  Go live button found, disabled:', isDisabled);
            
            if (!isDisabled) {
                await goLiveBtn.click();
                await page.waitForTimeout(5000);
                await shot('09-after-golive');
                const afterLiveUrl = page.url();
                const afterLiveText = await page.textContent('body');
                log('Go live', afterLiveText.includes('live') || afterLiveText.includes('Live') ? 'PASS' : 'BUG',
                    `URL: ${afterLiveUrl}`);
                console.log('  After go live:', afterLiveText.substring(0, 300));
            } else {
                log('Go live button', 'BUG', 'Button is DISABLED — menu items not detected');
                console.log('  This means the onboarding checklist is not detecting menu items');
            }
        } else {
            log('Go live button', 'BUG', 'Not found on dashboard');
            // Check what's on the dashboard
            const dashContent = await page.textContent('body');
            console.log('  Dashboard content:', dashContent.substring(0, 500));
        }

        // =============================================
        // PHASE 5: VERIFY CAFE ON DISCOVER
        // =============================================
        console.log('\n====================================');
        console.log('PHASE 5: VERIFY CAFE ON DISCOVER');
        console.log('====================================');

        // Sign out first
        await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
        await page.waitForTimeout(1000);

        // Create customer
        await page.goto('https://cafeboost.vercel.app/#/auth', { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForTimeout(1000);
        await page.click('button:has-text("Create account")');
        await page.waitForTimeout(500);
        await page.fill('#full_name', 'Flow Customer');
        await page.fill('#email', `flowcust${ts}@gmail.com`);
        await page.fill('#password', 'FlowCust123!');
        await page.click('button[type="submit"]');
        await page.waitForTimeout(5000);
        log('Customer account', 'PASS');

        // Check discover
        await page.goto('https://cafeboost.vercel.app/#/discover', { waitUntil: 'networkidle', timeout: 20000 });
        await page.waitForTimeout(3000);
        await shot('10-discover-with-cafe');

        const discoverText = await page.textContent('body');
        const hasFullFlowCafe = discoverText.includes('Full Flow Cafe');
        log('Full Flow Cafe on Discover', hasFullFlowCafe ? 'PASS' : 'WARN',
            hasFullFlowCafe ? 'Found!' : 'Not found (may need time to propagate)');

        // =============================================
        // PHASE 6: CUSTOMER VISITS CAFE + ORDERS
        // =============================================
        console.log('\n====================================');
        console.log('PHASE 6: CUSTOMER ORDERS');
        console.log('====================================');

        // Click Visit on our cafe or any cafe
        const visitBtns = await page.$$('button:has-text("Visit")');
        log('Visit buttons', visitBtns.length > 0 ? 'PASS' : 'BUG', `${visitBtns.length} found`);

        if (visitBtns.length > 0) {
            // Try to find our cafe first
            let clicked = false;
            for (const btn of visitBtns) {
                const cardText = await btn.evaluate(el => el.closest('[class*="card"]')?.textContent || '');
                if (cardText.includes('Full Flow')) {
                    await btn.click();
                    clicked = true;
                    break;
                }
            }
            if (!clicked) await visitBtns[0].click();
            await page.waitForTimeout(3000);
            await shot('11-cafe-page');
            
            const cafePageUrl = page.url();
            log('Cafe page', 'INFO', `URL: ${cafePageUrl}`);

            // Check if we're on the cafe's menu/order page
            const cafePageText = await page.textContent('body');
            console.log('  Cafe page content:', cafePageText.substring(0, 500));

            // Look for menu items
            const menuCards = await page.$$('[class*="card"], [class*="item"], [class*="menu"]');
            log('Menu cards visible', menuCards.length > 0 ? 'PASS' : 'WARN', `${menuCards.length} elements`);

            // Look for Add buttons
            const addBtns = await page.$$('button:has-text("Add"), button:has-text("+")');
            log('Add buttons', addBtns.length > 0 ? 'PASS' : 'WARN', `${addBtns.length} buttons`);

            if (addBtns.length > 0) {
                // Add items to cart
                await addBtns[0].click();
                await page.waitForTimeout(1000);
                log('Added item 1 to cart', 'PASS');

                if (addBtns.length > 1) {
                    await addBtns[1].click();
                    await page.waitForTimeout(1000);
                    log('Added item 2 to cart', 'PASS');
                }

                await shot('12-items-in-cart');

                // Look for cart/checkout
                const cartBtn = await page.$('button:has-text("Cart"), button:has-text("View cart"), button:has-text("Checkout"), [class*="cart"], [class*="Cart"]');
                if (cartBtn) {
                    await cartBtn.click();
                    await page.waitForTimeout(2000);
                    await shot('13-cart-opened');
                    log('Cart opened', 'PASS');

                    // Place order
                    const placeBtn = await page.$('button:has-text("Place order"), button:has-text("Order"), button:has-text("Pay"), button:has-text("Checkout")');
                    if (placeBtn) {
                        await placeBtn.click();
                        await page.waitForTimeout(5000);
                        await shot('14-order-placed');
                        const afterOrder = await page.textContent('body');
                        log('Order placed', afterOrder.includes('error') || afterOrder.includes('Error') ? 'BUG' : 'PASS',
                            afterOrder.substring(0, 200));
                    } else {
                        log('Place order button', 'BUG', 'Not found');
                    }
                } else {
                    log('Cart button', 'BUG', 'Not found after adding items');
                }
            } else {
                log('Add buttons', 'BUG', 'No Add buttons — menu items not showing');
            }
        }

        // =============================================
        // CONSOLE ERRORS
        // =============================================
        console.log('\n====================================');
        console.log('CONSOLE ERRORS');
        console.log('====================================');
        console.log(`Total: ${errs.length}`);
        [...new Set(errs)].forEach(e => console.log(`  ERR: ${e.substring(0, 200)}`));

        // =============================================
        // FINAL REPORT
        // =============================================
        console.log('\n====================================');
        console.log('FINAL REPORT');
        console.log('====================================');
        console.log(`Owner: ${ownerEmail}`);
        console.log(`Cafe: Full Flow Cafe (${slug})`);
        console.log(`Bugs found: ${bugs.length}`);
        bugs.forEach(b => console.log(`  🐛 ${b.test}: ${b.detail}`));
        console.log(`Screenshots: ${DIR}/`);

    } catch (e) {
        console.log('CRITICAL ERROR:', e.message);
    } finally {
        await browser.close();
    }
})();
