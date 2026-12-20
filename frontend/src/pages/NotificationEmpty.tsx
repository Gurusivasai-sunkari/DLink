import './notification-empty.css';

const categoryCopy: Record<string, [string, string]> = {
  Comments: ['No comments yet', 'New comment notifications will appear here.'],
  Replies: ['No replies yet', 'New replies will appear here.'],
  Likes: ['No likes yet', 'New like notifications will appear here.'],
  Polls: ['No poll updates yet', 'New poll notifications will appear here.'],
  Study: ['No study updates yet', 'New study notifications will appear here.'],
  Events: ['No event updates yet', 'New event notifications will appear here.'],
  Community: ['No community updates yet', 'New community notifications will appear here.'],
  Moderation: ['No moderation updates yet', 'New moderation notifications will appear here.'],
};

export function NotificationEmpty({ category }: { category: string }) {
  const [title, description] = category === 'All'
    ? ["You're all caught up", 'New notifications will appear here.']
    : categoryCopy[category] ?? ['Nothing here yet', 'New notifications in this category will appear here.'];
  return (
    <div className="flex flex-col items-center px-4 pb-12 pt-[clamp(3rem,15vh,9rem)] text-center">
      <svg viewBox="0 0 106 108" aria-hidden="true" focusable="false"
        className="notification-dilo mb-5 h-auto w-[88px] sm:w-[104px]"
        fill="#FFF7E9" stroke="#191917" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="51" cy="96" rx="39" ry="7" fill="#E8E0D6" stroke="none" />
        <path fill="#191917" d="M29 83q-8 5-6 10t10 0l4-5m7-1q-3 9 2 10t8-9" />
        <path d="M15 65c-2-17 8-30 25-35 2-7 7-12 12-11 4 1 1 5 0 8 19-1 34 11 35 29 1 21-14 35-34 35-20 0-35-9-38-26Z" />
        <g className="notification-dilo-lids" fill="none">
          <path d="M34 57q5 7 10-1m7-4q5 7 10-1" />
        </g>
        <g className="notification-dilo-open" fill="#191917" stroke="none">
          <ellipse cx="39" cy="57" rx="2.3" ry="3.1" />
          <ellipse cx="56" cy="52" rx="2.3" ry="3.1" />
        </g>
        <g className="notification-dilo-bell">
          <path d="M69 88a7 7 0 0 0 14 0" />
          <path d="M60 84c5-4 5-11 5-16 0-8 5-13 12-13s13 5 13 13c0 5 0 12 5 16q2 4-3 5H63q-5 0-3-5Z" />
        </g>
        <path d="M44 72q11 0 16-9c3-5 10-7 13-4 3 4-5 6-7 9-5 9-12 13-21 12" />
        <g className="notification-dilo-marks" fill="none">
          <path d="m78 26 8-2-6 8 8-2m6-19 7-2-6 8 7-2" />
        </g>
      </svg>
      <h2 className="text-lg font-bold text-[#20211F] sm:text-xl">{title}</h2>
      <p className="mt-2 text-sm text-[#55544E] sm:text-[15px]">{description}</p>
    </div>
  );
}
