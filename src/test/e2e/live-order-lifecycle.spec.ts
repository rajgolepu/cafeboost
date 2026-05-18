import { test, expect, type Page } from '@playwright/test';

// Configuration
const CUSTOMER = { email: 'golepu@gmail.com', pass: 'Golepu@2000' };
const OWNER = { email: '1golepu@gmail.com', pass: 'Golepu@2000' };
const TARGET_CAFE = "Raj Resto";

test.describe('Live Order Lifecycle', () => {
  
  test('Full Customer to Owner Workflow', async ({ browser }) => {
    // 1. Setup Isolated Contexts
    const ownerContext = await browser.newContext();
    const customerContext = await browser.newContext();
    
    const ownerPage = await ownerContext.newPage();
    const customerPage = await customerContext.newPage();

    // ── OWNER: LOGIN ──
    console.log('🚀 Owner: Logging in...');
    await ownerPage.goto('/#/for-cafes/auth');
    await ownerPage.waitForSelector('input[type="email"]', { timeout: 30000 });
    await ownerPage.locator('input[type="email"]').fill(OWNER.email);
    await ownerPage.locator('input[type="password"]').fill(OWNER.pass);
    await ownerPage.locator('button:has-text("Sign in")').click();
    await ownerPage.waitForURL(/.*dashboard/, { timeout: 30000 });
    console.log('✅ Owner: Logged in.');

    // ── CUSTOMER: LOGIN ──
    console.log('🚀 Customer: Logging in...');
    await customerPage.goto('/#/auth');
    await customerPage.waitForSelector('input[type="email"]', { timeout: 30000 });
    await customerPage.locator('input[type="email"]').fill(CUSTOMER.email);
    await customerPage.locator('input[type="password"]').fill(CUSTOMER.pass);
    await customerPage.getByRole('button', { name: /Sign In/i }).first().click();
    await expect(customerPage).toHaveURL(/.*discover|.*app/, { timeout: 30000 });
    console.log('✅ Customer: Logged in.');

    // ── CUSTOMER: PLACE ORDER ──
    console.log(`🚀 Customer: Picking cafe "${TARGET_CAFE}"...`);
    await customerPage.goto('/#/discover');
    const cafeCard = customerPage.locator('.card, .p-5').filter({ hasText: TARGET_CAFE }).first();
    await cafeCard.waitFor({ state: 'visible' });
    await cafeCard.locator('button:has-text("Visit")').click();
    
    await customerPage.waitForURL(/.*app/, { timeout: 20000 });
    await customerPage.goto('/#/app/menu');
    await customerPage.waitForSelector('button:has-text("Add")', { timeout: 20000 });
    await customerPage.locator('button:has-text("Add")').first().click();
    
    console.log('🚀 Customer: Proceeding to checkout...');
    await customerPage.locator('button:has-text("item")').click();
    await customerPage.locator('button:has-text("Pay")').click();
    
    console.log('🚀 Customer: Selecting Cash payment...');
    await customerPage.waitForSelector('button:has-text("Pay Cash at Counter")', { timeout: 15000 });
    await customerPage.locator('button:has-text("Pay Cash at Counter")').click();
    
    await customerPage.waitForURL(/.*app\/orders/, { timeout: 20000 });
    
    // Capture the Order ID from the tracking page
    const orderIdElement = customerPage.locator('p:has-text("Order #")').first();
    await expect(orderIdElement).toBeVisible({ timeout: 15000 });
    const orderText = await orderIdElement.innerText();
    const orderShortId = orderText.replace('Order #', '').trim();
    console.log(`✅ Customer: Order placed. ID: ${orderShortId}`);

    // ── OWNER: PROCESS ORDER ──
    console.log('🚀 Owner: Opening orders board...');
    await ownerPage.goto('/#/owner/orders');
    
    // Ensure "Live Board" is active
    const liveBoardTab = ownerPage.getByRole('button', { name: /Live Board/i });
    if (await liveBoardTab.isVisible()) {
        await liveBoardTab.click();
    }

    // Find the specific order card using the Short ID
    console.log(`🚀 Owner: Looking for order #${orderShortId}...`);
    const orderCard = ownerPage.locator('.card, .border').filter({ hasText: orderShortId }).first();
    
    // Retry logic for owner board with shorter intervals
    let found = false;
    for (let i = 0; i < 5; i++) {
        try {
            await orderCard.waitFor({ state: 'visible', timeout: 5000 });
            found = true;
            break;
        } catch (e) {
            console.log(`⚠️ Order card not found (Attempt ${i+1}), reloading...`);
            await ownerPage.reload();
            await ownerPage.waitForLoadState('networkidle');
        }
    }
    
    if (!found) throw new Error(`Failed to find order card for #${orderShortId}`);

    // Flow: Accept -> Start preparing -> Mark ready
    const workflowSteps = [
      { action: 'Accept', nextAction: 'Start preparing', customerStatus: 'ACCEPTED' },
      { action: 'Start preparing', nextAction: 'Mark ready', customerStatus: 'PREPARING' },
      { action: 'Mark ready', nextAction: 'Complete', customerStatus: 'READY' }
    ];

    for (const step of workflowSteps) {
      console.log(`🚀 Owner: Clicking "${step.action}"...`);
      const btn = orderCard.getByRole('button', { name: step.action, exact: true });
      await btn.click();
      
      // Wait for the next button to appear on Owner side
      await expect(orderCard.getByRole('button', { name: step.nextAction, exact: true })).toBeVisible({ timeout: 10000 });
      
      // Verify Customer side reflects the status (without reload if possible, but reload is safer)
      console.log(`🚀 Verification: Checking customer status is "${step.customerStatus}"...`);
      await customerPage.reload(); 
      await expect(customerPage.locator(`text=${step.customerStatus}`).first()).toBeVisible({ timeout: 10000 });
    }

    // Cash Collection
    console.log('🚀 Owner: Collecting cash payment...');
    const collectBtn = orderCard.locator('button:has-text("Collect Payment")');
    if (await collectBtn.isVisible()) {
        await collectBtn.click();
        const confirmCollectBtn = ownerPage.locator('button:has-text("Collect")').filter({ hasText: "Cash" });
        await confirmCollectBtn.waitFor({ state: 'visible', timeout: 5000 });
        await confirmCollectBtn.click();
        
        // Wait for Collect Payment button to disappear
        await expect(collectBtn).not.toBeVisible({ timeout: 10000 });
        console.log('✅ Owner: Cash collected.');
    }

    // Verify "Complete" is now enabled (it was disabled if payment was pending)
    const completeBtn = orderCard.getByRole('button', { name: 'Complete', exact: true });
    await expect(completeBtn).toBeEnabled({ timeout: 5000 });

    console.log('🚀 Owner: Finalizing order (Complete)...');
    await completeBtn.click();
    
    // Wait for order to disappear from Live Board
    await expect(orderCard).not.toBeVisible({ timeout: 10000 });
    console.log('✅ Owner: Full lifecycle finished.');
    
    // ── FINAL SYNC VERIFICATION ──
    console.log('🚀 Final Verification: Checking customer view for "Done"...');
    await customerPage.reload(); 
    await expect(customerPage.locator('text=Done').first()).toBeVisible({ timeout: 15000 });
    console.log('⭐ SUCCESS: Life cycle verified from both ends.');

    await ownerContext.close();
    await customerContext.close();
  });
});


