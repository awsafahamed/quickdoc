import type { Metadata } from 'next';
import { LegalPage } from '../legal-page';

export const metadata: Metadata = { title: 'Terms of Service | Tabibi' };

export default function Terms() {
  return (
    <LegalPage title="Terms of Service" updated="6 December 2026">
      <p>These terms govern your use of Tabibi (the “Service”), a marketplace that connects customers with print shops, delivery riders and attestation agents in Sri Lanka. By creating an account, continuing as a guest or placing an order you agree to them.</p>
      <h2>1. What Tabibi does</h2>
      <p>Tabibi lets you upload documents for printing, buy stationery, arrange delivery, and book document attestation and return services. Printing and products are provided by independent partner shops, deliveries by independent riders and attestation by independent agents. Tabibi provides the platform, matching, tracking and payment recording between you and those partners.</p>
      <h2>2. Your account</h2>
      <ul>
        <li>Give accurate details and keep your password private. You are responsible for activity on your account.</li>
        <li>You must be at least 18, or use the Service with a parent or guardian’s permission.</li>
        <li>Guest orders are available without an account. Guest data is removed after a short period unless you save it to an account.</li>
      </ul>
      <h2>3. Orders and prices</h2>
      <ul>
        <li>The price shown before you confirm includes printing, delivery and any fees, and is in Sri Lankan rupees (LKR).</li>
        <li>An order starts when a shop accepts it. A shop or rider may decline, and we will tell you if that happens.</li>
        <li>You may cancel until the shop starts printing. After that the order may not be cancellable or refundable.</li>
      </ul>
      <h2>4. Payment</h2>
      <p>Orders are currently paid in cash to the rider on delivery. You must be available at the delivery address and have the right amount ready. Repeated failed deliveries or unpaid orders may lead to account restrictions.</p>
      <h2>5. Documents you upload</h2>
      <ul>
        <li>You confirm you have the right to print or copy every document you upload. Do not upload illegal, infringing or harmful material.</li>
        <li>Shops receive only the files needed to fulfil your order. Files are stored privately and deleted after the retention period described in the Privacy Policy.</li>
        <li>We may refuse or remove content that breaks these terms or the law.</li>
      </ul>
      <h2>6. Delivery and handover codes</h2>
      <p>Orders use handover codes so that a document or parcel is released only to the right person. Share a code only with the rider or shop it was issued for. Codes are not a replacement for checking your order on receipt.</p>
      <h2>7. Attestation and original documents</h2>
      <p>For attestation and return services, riders collect and return original documents. Tell us about any original that is irreplaceable and keep copies where you can. Agents decide whether a document can be attested under the law, and fees paid for a completed attempt may be non-refundable if the document is rejected.</p>
      <h2>8. Problems and refunds</h2>
      <p>If an order is wrong, late, damaged or missing, contact support from the app within 48 hours of delivery. We will work with the shop and rider to reprint, redeliver or refund where it is fair to do so.</p>
      <h2>9. Acceptable use</h2>
      <p>Do not misuse the Service: no fraud, harassment of riders or shop staff, automated scraping, attempts to bypass security, or fake orders. We may suspend or close accounts that do.</p>
      <h2>10. Liability</h2>
      <p>We work to keep the Service available and accurate, but it is provided “as is”. To the extent allowed by law, Tabibi is not liable for indirect losses, and our total liability for an order is limited to the amount you paid for that order. Nothing here limits rights you cannot lose under Sri Lankan law.</p>
      <h2>11. Changes and contact</h2>
      <p>We may update these terms and will show the new date above. Continued use means you accept the update. For questions, contact support through the Help &amp; support section of the app. These terms are governed by the laws of Sri Lanka.</p>
    </LegalPage>
  );
}
