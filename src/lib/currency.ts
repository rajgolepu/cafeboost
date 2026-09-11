/** Centralised currency rendering. Defaults to INR (₹) since this build targets India. */
export function currencySymbol(code?: string | null): string {
  const c = (code ?? "INR").toUpperCase();
  if (c === "INR") return "₹";
  if (c === "USD") return "$";
  if (c === "EUR") return "€";
  if (c === "GBP") return "£";
  return c + " ";
}

/**
 * Format a monetary amount for display.
 *
 * Indian market convention: whole rupees show no decimal places (₹150,
 * not ₹150.00). Paise are shown only when the amount has a fractional
 * part (₹149.50). This matches how prices appear on Indian menus and
 * receipts and avoids the "foreign app" feel of always showing .00.
 */
export function fmtMoney(amount: number | string, code?: string | null): string {
  const n = Number(amount) || 0;
  const sym = currencySymbol(code);
  // Show decimals only when there is a meaningful fractional part.
  const hasDecimals = Math.abs(n - Math.round(n)) >= 0.005;
  return `${sym}${hasDecimals ? n.toFixed(2) : Math.round(n).toString()}`;
}

/**
 * Format for formal documents (invoices, receipts) using the Indian
 * number system (en-IN locale: 1,00,000 grouping) with explicit currency.
 */
export function fmtInvoice(amount: number | string, currencyCode?: string | null): string {
  const n = Number(amount) || 0;
  const code = (currencyCode ?? "INR").toUpperCase();
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: code,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    // Fallback for unsupported currency codes
    return `${currencySymbol(code)}${n.toFixed(2)}`;
  }
}
