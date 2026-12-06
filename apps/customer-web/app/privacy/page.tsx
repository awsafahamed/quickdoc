import type { Metadata } from 'next';
import { LegalPage } from '../legal-page';

export const metadata: Metadata = { title: 'Privacy Policy | Tabibi' };

export default function Privacy() {
  return (
    <LegalPage title="Privacy Policy" updated="6 December 2026">
      <p>This policy explains what personal data Tabibi collects, why, who sees it and the choices you have. We handle personal data in line with Sri Lanka’s Personal Data Protection Act, No. 9 of 2022.</p>
      <h2>1. What we collect</h2>
      <ul>
        <li><b>Account details:</b> name, email, phone number and password (stored as a one-way hash).</li>
        <li><b>Orders:</b> documents you upload, print options, delivery addresses, order history and payment records.</li>
        <li><b>Location:</b> your location when you choose “Use my location” or track a delivery, and riders’ location while they are online or on a delivery.</li>
        <li><b>Device data:</b> push notification tokens and basic technical logs used to keep the Service secure and working.</li>
      </ul>
      <h2>2. Why we use it</h2>
      <ul>
        <li>To run your orders: send files to the shop, assign a rider and show live tracking.</li>
        <li>To contact you about your orders, security and support, including push notifications and email.</li>
        <li>To prevent fraud and abuse, keep records required by law and improve the Service.</li>
        <li>To send offers or announcements only where you have not opted out.</li>
      </ul>
      <h2>3. Who sees your data</h2>
      <ul>
        <li><b>Shops</b> see the documents and details needed to print and hand over your order.</li>
        <li><b>Riders</b> see pickup and delivery addresses, your name and phone number for the delivery, and the handover code process, but not your documents’ contents.</li>
        <li><b>Attestation agents</b> see the originals and details needed for your booking.</li>
        <li><b>Service providers</b> that host our systems, send email or push notifications and show maps, under agreements that protect your data.</li>
        <li>Authorities, when required by law. We do not sell your personal data.</li>
      </ul>
      <h2>4. How long we keep it</h2>
      <ul>
        <li>Uploaded documents that are not used in an order are deleted after the retention period set on the platform (30 days by default). Documents used in an order are removed after the order is completed and the dispute period has passed.</li>
        <li>Guest data is removed shortly after the order unless you save it to an account.</li>
        <li>Order and payment records are kept as long as tax and accounting rules require.</li>
        <li>Rider location trails are kept only as long as needed to resolve delivery questions.</li>
      </ul>
      <h2>5. Security</h2>
      <p>Files are stored privately and shared only through short-lived links. Handover codes are encrypted. Access to personal data is limited to people who need it to run your order.</p>
      <h2>6. Your rights</h2>
      <p>You can ask to access, correct, download or delete your personal data, withdraw consent, or object to marketing. You can delete your account from the Profile &amp; security section of the app. Some records must be kept by law. Contact support from the app to make a request, and if you are unhappy with our response you may complain to the Data Protection Authority of Sri Lanka.</p>
      <h2>7. Children</h2>
      <p>The Service is not meant for children under 18 acting alone.</p>
      <h2>8. Changes</h2>
      <p>We will show a new “last updated” date when this policy changes and tell you about important changes in the app.</p>
    </LegalPage>
  );
}
