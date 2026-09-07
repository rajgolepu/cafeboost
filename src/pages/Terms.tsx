import { Link } from "react-router-dom";
import { LegalPageShell, LegalSection, LegalList } from "@/components/LegalPageShell";

/**
 * Public terms of use. Kept deliberately short and readable — CafeBoost is
 * software connecting you with the cafe you order from; the cafe is the
 * seller of the food. Anything beyond that structure (entity names,
 * dispute-resolution venue etc.) is flagged for professional legal review
 * in docs/LEGAL_COMPLIANCE_2026-09.md rather than invented here.
 */
const SUPPORT_EMAIL = "hello@cafeboost.app";

export default function TermsPage() {
  return (
    <LegalPageShell title="Terms of use" updated="7 September 2026">
      <p>
        These terms apply when you use the CafeBoost app or website to order from,
        book a table at, or earn loyalty with a participating cafe. By using CafeBoost
        you agree to them.
      </p>

      <LegalSection heading="What CafeBoost is">
        <p>
          CafeBoost provides ordering, table-booking and loyalty software to cafes.
          When you place an order, your purchase is from the cafe — CafeBoost is not
          the seller of the food or goods, does not prepare them, and is not
          responsible for their quality, allergen information, or hygiene. Payments are
          processed by our payment provider on the cafe's behalf.
        </p>
      </LegalSection>

      <LegalSection heading="Your account">
        <LegalList
          items={[
            "You sign in with your phone number and a one-time code. Keep access to that phone number.",
            "Give accurate details (name, phone) — the cafe relies on them to serve your order.",
            "You are responsible for activity from your account. If you think someone else has access, contact us immediately.",
          ]}
        />
      </LegalSection>

      <LegalSection heading="Orders, bookings and payments">
        <LegalList
          items={[
            "Prices, menu items, availability and taxes are set by the cafe and shown before you pay.",
            "Once a cafe accepts your order, its preparation and any refunds or cancellations are handled by the cafe per its policy; CafeBoost assists and can help you reach them.",
            "Loyalty points, rewards and referrals are administered per the cafe's program as displayed in the app, and points have no cash value.",
          ]}
        />
      </LegalSection>

      <LegalSection heading="Acceptable use">
        <p>
          Don't misuse the service: no fraudulent orders or payments, no scraping, no
          attempting to access other customers' or cafes' data, and no interfering with
          the service. We may suspend accounts that do.
        </p>
      </LegalSection>

      <LegalSection heading="Availability and liability">
        <p>
          We work hard to keep CafeBoost available, but we cannot promise uninterrupted
          service. To the extent permitted by applicable law, CafeBoost's liability for
          the software itself is limited to the amount you paid through CafeBoost for
          the affected transaction. Nothing here limits rights you have as a consumer
          under law, including the Consumer Protection Act 2019.
        </p>
      </LegalSection>

      <LegalSection heading="Changes and contact">
        <p>
          We may update these terms as the service changes; the date at the top shows
          the current version. Questions:{" "}
          <a className="text-accent font-semibold hover:underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
          See our <Link to="/privacy" className="text-accent font-semibold hover:underline">privacy</Link> page
          for how your data is handled.
        </p>
      </LegalSection>
    </LegalPageShell>
  );
}
