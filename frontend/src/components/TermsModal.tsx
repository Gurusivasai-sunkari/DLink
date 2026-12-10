import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { Modal } from './Modal';

interface TermsModalProps {
  open: boolean;
  onClose: () => void;
  version?: string;
}

export const TermsModal: React.FC<TermsModalProps> = ({
  open,
  onClose,
  version = 'v1.0',
}) => {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`DLink Terms & Community Guidelines (${version})`}
    >
      <div className="space-y-4 text-xs leading-relaxed text-[#334155] max-h-[65vh] overflow-y-auto pr-1">
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
          DLink is an independent digital campus community platform. It is not officially affiliated with or approved by SRM University-AP unless explicitly announced.
        </div>

        <section className="space-y-1.5">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#20211F]">
            <ShieldCheck className="h-4 w-4 text-[#526457]" />
            Terms &amp; Conditions
          </h3>
          <ul className="list-disc pl-5 space-y-1">
            <li>
              <strong>Authentic Student Identity:</strong> You must submit accurate registration details (College Email, Registration Number, Official Name, Date of Birth). College email is collected for security contact and possible authorized manual cross-checking.
            </li>
            <li>
              <strong>One Account Policy:</strong> Claiming another student&apos;s registration number, college email, or identity is strictly prohibited.
            </li>
            <li>
              <strong>Immutable Verified Fields:</strong> Verified registration numbers, official names, college emails, and birth dates cannot be modified through ordinary profile edits.
            </li>
          </ul>
        </section>

        <section className="space-y-1.5">
          <h3 className="text-sm font-bold text-[#20211F]">Community Guidelines</h3>
          <ul className="list-disc pl-5 space-y-1">
            <li>
              <strong>Zero Tolerance for Abuse:</strong> Abusive language, hate speech, harassment, bullying, threats, and doxxing are prohibited across posts, comments, study threads, and community chat.
            </li>
            <li>
              <strong>Responsible Anonymous Posting:</strong> Anonymous mode hides your identity from ordinary peers. Misuse of anonymity for harassment, threats, or impersonation remains subject to authorized moderation review.
            </li>
            <li>
              <strong>Reporting &amp; Moderation Process:</strong> Restricted-word matches or student reports enter a moderator review queue. Confirmed violations can result in content removal, strikes, temporary restrictions, or account suspension with an appeal process.
            </li>
          </ul>
        </section>
      </div>
    </Modal>
  );
};
