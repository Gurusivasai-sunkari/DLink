import type {
  AppNotification,
  CampusEvent,
  CampusIdea,
  CampusMood,
  CommunityPost,
  LostFoundItem,
  ModerationReport,
  OpenMicEntry,
  PublicAuthor,
  SeniorQuestion,
  StudyDoubt,
  StudyGroup,
  StudyNote,
  TeamListing,
  UserProfile,
} from '../types';

export const CURRENT_USER: UserProfile = {
  id: 'u-me',
  role: 'student',
  name: 'Aarav Mehta',
  handle: '@aarav.cs',
  initials: 'AM',
  avatarColor: 'bg-indigo-600 text-white',
  department: 'Computer Science',
  year: '3rd Year',
  bio: 'Building side projects, surviving DBMS labs, and hunting for the best filter coffee on campus.',
  interests: ['Tech & Coding', 'Campus Life', 'Startups', 'Photography', 'Design'],
  skills: ['TypeScript', 'React', 'UI Design', 'Python', 'Public Speaking'],
  discoverable: true,
  defaultAnonymous: false,
  streakDays: 6,
  selectedMood: 'Motivated',
};

export const STUDENTS: PublicAuthor[] = [
  {
    id: 'u-1',
    name: 'Diya Krishnan',
    handle: '@diya.design',
    avatarColor: 'bg-violet-600 text-white',
    initials: 'DK',
    department: 'Design & HCI',
    year: '3rd Year',
    verified: true,
  },
  {
    id: 'u-2',
    name: 'Rohan Kulkarni',
    handle: '@rohan.ece',
    avatarColor: 'bg-sky-600 text-white',
    initials: 'RK',
    department: 'Electronics',
    year: '4th Year',
    verified: true,
  },
  {
    id: 'u-3',
    name: 'Zoya Siddiqui',
    handle: '@zoya.writes',
    avatarColor: 'bg-emerald-600 text-white',
    initials: 'ZS',
    department: 'Computer Science',
    year: '2nd Year',
    verified: true,
  },
  {
    id: 'u-4',
    name: 'Kabir Nair',
    handle: '@kabir.ml',
    avatarColor: 'bg-amber-600 text-white',
    initials: 'KN',
    department: 'AI & Data Science',
    year: '4th Year',
    verified: true,
  },
  {
    id: 'u-5',
    name: 'Meera Joshi',
    handle: '@meera.mech',
    avatarColor: 'bg-rose-600 text-white',
    initials: 'MJ',
    department: 'Mechanical',
    year: '3rd Year',
    verified: true,
  },
];

export const INITIAL_POSTS: CommunityPost[] = [
  {
    id: 'post-1',
    isAnonymous: true,
    category: 'Confessions',
    title: 'The quiet corner on Library Floor 3 saved my semester',
    content:
      'I used to feel super intimidated sitting in the main reading hall because everyone looked like they had their whole life figured out. Found the two window desks behind the Economics shelves last month and honestly, that little spot got me through three midsems without burning out. To whoever leaves encouraging sticky notes on the wooden divider—thank you.',
    tags: ['Library', 'Wholesome', 'Midsems'],
    timestamp: '22m ago',
    createdAtMs: Date.now() - 22 * 60 * 1000,
    likes: 84,
    shares: 12,
    comments: [
      {
        id: 'c-101',
        isAnonymous: true,
        content: 'Wait I know that exact sticky note! "Drink water and breathe" was there yesterday.',
        timestamp: '14m ago',
        likes: 19,
        replies: [
          {
            id: 'r-101',
            isAnonymous: false,
            author: STUDENTS[2],
            content: 'Low-key the best community tradition on campus right now.',
            timestamp: '9m ago',
            likes: 7,
          },
        ],
      },
    ],
  },
  {
    id: 'post-2',
    isAnonymous: false,
    author: STUDENTS[0],
    category: 'Campus Life',
    title: 'Should the Central Canteen stay open till 1 AM during exam weeks?',
    content:
      'Half the hostel blocks are awake reviewing Operating Systems past midnight and the only option is vending machine chips. Put together a quick student pulse poll so we can take real numbers to the Student Council meeting on Thursday.',
    tags: ['Canteen', 'HostelLife', 'StudentPulse'],
    timestamp: '1h ago',
    createdAtMs: Date.now() - 60 * 60 * 1000,
    likes: 142,
    shares: 31,
    poll: {
      question: 'Best late-night canteen schedule during exam weeks?',
      endsIn: '18h left',
      options: [
        { id: 'opt-1', text: 'Open till 1:00 AM with tea & Maggi', votes: 184 },
        { id: 'opt-2', text: '24/7 coffee + grab-and-go counter', votes: 97 },
        { id: 'opt-3', text: 'Keep 11 PM close, add hostel kettles', votes: 21 },
      ],
    },
    comments: [
      {
        id: 'c-201',
        isAnonymous: false,
        author: STUDENTS[1],
        content: '1 AM Maggi + ginger chai would literally boost the campus GPA by 0.4.',
        timestamp: '41m ago',
        likes: 34,
        replies: [],
      },
    ],
  },
  {
    id: 'post-3',
    isAnonymous: true,
    category: 'Opinions',
    title: 'Unpopular opinion: 8:30 AM labs should not have surprise attendance at 8:31',
    content:
      'If the campus shuttle arrives at 8:29 at the North Gate, expecting students to teleport to Block C by 8:31 is wild. Give a 5-minute grace window so people actually focus on the experiment instead of sprinting up four flights of stairs.',
    tags: ['Labs', 'Shuttle', 'CampusTalk'],
    timestamp: '3h ago',
    createdAtMs: Date.now() - 3 * 60 * 60 * 1000,
    likes: 219,
    shares: 45,
    isHotTake: true,
    comments: [
      {
        id: 'c-301',
        isAnonymous: true,
        content: '100% agree. Especially when the shuttle runs every 15 minutes.',
        timestamp: '2h ago',
        likes: 41,
        replies: [],
      },
    ],
  },
  {
    id: 'post-4',
    isAnonymous: false,
    author: STUDENTS[3],
    category: 'Achievements',
    title: 'Our 3-person sophomore/senior team just made Smart Campus Finals!',
    content:
      'Started from a random "Find Your Team" post on campus three weeks ago. We built an energy-usage tracker for empty lecture halls using ESP32 + React. Happy to share our pitch deck structure with anyone prepping for next month’s hackathon!',
    tags: ['Hackathon', 'BuildInPublic', 'IoT'],
    timestamp: '5h ago',
    createdAtMs: Date.now() - 5 * 60 * 60 * 1000,
    likes: 168,
    shares: 24,
    comments: [
      {
        id: 'c-401',
        isAnonymous: false,
        author: STUDENTS[4],
        content: 'Huge congrats Kabir! Would love to check out how you handled the sensor calibration.',
        timestamp: '4h ago',
        likes: 12,
        replies: [],
      },
    ],
  },
  {
    id: 'post-5',
    isAnonymous: false,
    author: STUDENTS[2],
    category: 'Campus Stories',
    title: 'Golden hour from the Architecture terrace after today’s rain',
    content:
      'Everyone ran inside when the drizzle started, then 20 minutes later the whole quad turned amber and smelled like wet concrete and eucalyptus. Easily my favorite campus evening this semester.',
    imageUrl:
      'https://images.unsplash.com/photo-1541339907198-e08756dedf3f?auto=format&fit=crop&w=1200&q=80',
    tags: ['CampusVibes', 'Photography', 'Evening'],
    timestamp: '7h ago',
    createdAtMs: Date.now() - 7 * 60 * 60 * 1000,
    likes: 256,
    shares: 39,
    comments: [],
  },
  {
    id: 'post-6',
    isAnonymous: true,
    category: 'Random Talks',
    title: 'Does anyone else pretend to check their phone when walking past someone you vaguely know from orientation?',
    content:
      'We talked once in August 2024 about hostel Wi-Fi and now we lock eyes outside the auditorium every Tuesday and silently commit to checking our weather app.',
    tags: ['Relatable', 'Funny', 'CampusHumor'],
    timestamp: '9h ago',
    createdAtMs: Date.now() - 9 * 60 * 60 * 1000,
    likes: 312,
    shares: 68,
    isFunZone: true,
    comments: [
      {
        id: 'c-601',
        isAnonymous: true,
        content: 'The classic "suddenly fascinated by the lock screen clock" move.',
        timestamp: '8h ago',
        likes: 57,
        replies: [],
      },
    ],
  },
];

export const INITIAL_DOUBTS: StudyDoubt[] = [
  {
    id: 'd-1',
    subject: 'Data Structures',
    category: 'Programming',
    title: 'When do we prefer Red-Black Trees over AVL Trees in real systems?',
    details:
      'I get that AVL is more strictly balanced (height diff <= 1), so lookups are slightly faster. Why does Linux CFS or Java TreeMap use Red-Black instead?',
    isAnonymous: true,
    timestamp: '35m ago',
    solved: true,
    answers: [
      {
        id: 'da-1',
        isAnonymous: false,
        author: STUDENTS[3],
        content:
          'Great intuition! Red-Black trees need at most 2 rotations on insert/delete (amortized O(1) rotations), whereas AVL can trigger O(log n) rotations on deletions cascading up. So write-heavy workloads like schedulers and standard library maps prefer Red-Black.',
        timestamp: '20m ago',
        upvotes: 28,
        isAccepted: true,
      },
    ],
  },
  {
    id: 'd-2',
    subject: 'DBMS',
    category: 'Theory',
    title: 'Quick sanity check on BCNF vs 3NF decomposition losslessness',
    details:
      'In tomorrow’s quiz, if a relation is decomposed into BCNF, is dependency preservation always guaranteed? Our slides say no, can someone give a 2-line counterexample?',
    isAnonymous: false,
    author: STUDENTS[2],
    timestamp: '2h ago',
    solved: false,
    answers: [
      {
        id: 'da-2',
        isAnonymous: true,
        content:
          'Classic counterexample: R(A,B,C) with AB -> C and C -> B. BCNF splits into (C,B) and (A,C) which loses AB -> C! 3NF preserves all FDs and stays lossless; BCNF guarantees lossless join but not always dependency preservation.',
        timestamp: '1h ago',
        upvotes: 17,
      },
    ],
  },
  {
    id: 'd-3',
    subject: 'Computer Networks',
    category: 'Labs',
    title: 'Wireshark lab #4: why are TCP ACK numbers jumping by 1460 instead of 1?',
    details:
      'Trying to finish Lab 4 before 5 PM submission. Seeing Seq=1, Ack=1, then next packet Seq=1461.',
    isAnonymous: false,
    author: STUDENTS[1],
    timestamp: '4h ago',
    solved: false,
    answers: [],
  },
];

export const INITIAL_NOTES: StudyNote[] = [
  {
    id: 'n-1',
    title: 'Complete Graph Algorithms Cheat Sheet (BFS to Dinic)',
    subject: 'Data Structures',
    description: 'Clean visual diagrams, complexity table, and edge-case pitfalls for midsem revision.',
    authorName: 'Kabir Nair',
    fileType: 'PDF',
    pages: 14,
    downloads: 342,
    timestamp: 'Yesterday',
    previewText:
      '1. Traversal & Shortest Paths: BFS O(V+E), Dijkstra O((V+E) log V) [no negative weights], Bellman-Ford O(VE)...\n2. MST: Kruskal with DSU path compression + union by rank.\n3. Topological Sort: Kahn’s algorithm detects cycles when processed count < V.',
  },
  {
    id: 'n-2',
    title: 'DBMS Normalization & Indexing Quick-Revise Deck',
    subject: 'DBMS',
    description: 'Step-by-step closure method, B+ Tree node splitting examples, and SQL isolation levels.',
    authorName: 'Diya Krishnan',
    fileType: 'Deck',
    pages: 26,
    downloads: 218,
    timestamp: '2 days ago',
    previewText:
      'Canonical Cover Steps:\n• Split RHS into single attributes\n• Remove extraneous attributes on LHS\n• Remove redundant dependencies using attribute closure X+.',
  },
  {
    id: 'n-3',
    title: 'Discrete Math & Probability Solved PYQ Pack (2022–2025)',
    subject: 'Mathematics',
    description: 'Annotated solutions for recurrence relations, Bayes theorem, and generating functions.',
    authorName: 'Meera Joshi',
    fileType: 'PDF',
    pages: 32,
    downloads: 489,
    timestamp: '4 days ago',
    previewText:
      'Master Theorem quick patterns + Characteristic equation roots when multiplicity m=2: a_n = (c1 + c2*n)r^n.',
  },
  {
    id: 'n-4',
    title: 'Java Concurrency & Streams Lab Reference',
    subject: 'Java',
    description: 'Practical snippets for ExecutorService, CompletableFuture, and Stream collectors.',
    authorName: 'Zoya Siddiqui',
    fileType: 'MD',
    pages: 9,
    downloads: 164,
    timestamp: '1 week ago',
    previewText:
      'CompletableFuture.supplyAsync(() -> fetch()).thenApply(parse).exceptionally(fallback); Always shut down custom thread pools in finally.',
  },
];

export const INITIAL_STUDY_GROUPS: StudyGroup[] = [
  {
    id: 'sg-1',
    name: 'DSA Night Owls',
    subject: 'Data Structures',
    description: 'Daily 45-min LeetCode / Striver sheet problem walkthroughs over voice or library table 4.',
    goal: 'Solve 120 core interview patterns before placements',
    memberCount: 18,
    maxMembers: 25,
    schedule: 'Mon, Wed, Fri • 8:30 PM',
    joined: true,
  },
  {
    id: 'sg-2',
    name: 'DBMS & SQL Sprint',
    subject: 'DBMS',
    description: 'Query tuning, ER-to-relational mapping drills, and past paper mock reviews.',
    goal: 'Ace Endsem DBMS with 90%+ confidence',
    memberCount: 12,
    maxMembers: 20,
    schedule: 'Tue, Thu • 6:00 PM',
    joined: false,
  },
  {
    id: 'sg-3',
    name: 'Engineering Math Circle',
    subject: 'Mathematics',
    description: 'Friendly peer-led problem solving for Linear Algebra, Laplace, and Probability.',
    goal: 'Weekly tutorial sheet completion together',
    memberCount: 15,
    maxMembers: 20,
    schedule: 'Sat • 11:00 AM',
    joined: false,
  },
];

export const SUBJECT_COMMUNITIES = [
  { name: 'Java', members: 412, activeDoubts: 9, color: 'bg-orange-50 text-orange-700 border-orange-200' },
  { name: 'C Programming', members: 365, activeDoubts: 14, color: 'bg-blue-50 text-blue-700 border-blue-200' },
  { name: 'Data Structures', members: 580, activeDoubts: 21, color: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  { name: 'Mathematics', members: 490, activeDoubts: 11, color: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { name: 'DBMS', members: 328, activeDoubts: 8, color: 'bg-violet-50 text-violet-700 border-violet-200' },
  { name: 'Computer Networks', members: 274, activeDoubts: 6, color: 'bg-sky-50 text-sky-700 border-sky-200' },
];

export const INITIAL_SENIOR_QUESTIONS: SeniorQuestion[] = [
  {
    id: 'sq-1',
    topic: 'Projects',
    question:
      'I’m in 2nd year and know basic React + C++. Should I build one deeper full-stack product or 4 small mini-projects before summer internships?',
    isAnonymous: true,
    timestamp: '2h ago',
    replies: [
      {
        id: 'sr-1',
        seniorName: 'Rohan Kulkarni',
        seniorRole: '4th Year ECE • Ex-Intern @ Razorpay',
        initials: 'RK',
        answer:
          'Build ONE real project you actually deploy and iterate on (plus maybe 1 hackathon prototype). Recruiters ask deep "why did you choose X over Y" questions—a project with real edge cases, auth, and testing gives you 10x better stories than 4 tutorial clones.',
        helpfulCount: 34,
      },
    ],
  },
  {
    id: 'sq-2',
    topic: 'Academics',
    question: 'How strict is the grading curve in Operating Systems when labs go well but midsem was average?',
    isAnonymous: false,
    author: STUDENTS[2],
    timestamp: '6h ago',
    replies: [
      {
        id: 'sr-2',
        seniorName: 'Kabir Nair',
        seniorRole: '4th Year AI & DS • TA for Systems',
        initials: 'KN',
        answer:
          'OS labs carry 25% weight and usually have high variance—scoring 22+/25 there easily bumps you one full grade band on relative grading. Focus on understanding scheduling & deadlocks for the endsem.',
        helpfulCount: 21,
      },
    ],
  },
];

export const INITIAL_TEAMS: TeamListing[] = [
  {
    id: 't-1',
    title: 'Campus Shuttle Live ETA App',
    type: 'Hackathon',
    description:
      'Building a crowd-sourced + GPS campus shuttle tracker for the 36-hour Winter Innovation Hack. Backend FastAPI skeleton is ready!',
    requiredSkills: ['React Native / PWA', 'UI Design', 'Maps API'],
    teamSize: 4,
    membersNeeded: 2,
    postedBy: STUDENTS[3],
    timestamp: '1h ago',
  },
  {
    id: 't-2',
    title: 'Short Film: "48 Hours Before Submissions"',
    type: 'Creative',
    description:
      'Looking for an editor and sound designer for a 4-minute comedy-drama shot around the hostels for the Annual Cultural Fest.',
    requiredSkills: ['Premiere / DaVinci', 'Sound Mixing'],
    teamSize: 4,
    membersNeeded: 1,
    postedBy: STUDENTS[0],
    timestamp: '4h ago',
  },
  {
    id: 't-3',
    title: 'Smart Lab Inventory & Checkout Kiosk',
    type: 'Project',
    description:
      'Hardware + web dashboard for Electronics Club components so students stop losing Arduino Nanos before project expos.',
    requiredSkills: ['TypeScript', 'Embedded C', 'QR Scanning'],
    teamSize: 3,
    membersNeeded: 1,
    postedBy: STUDENTS[1],
    timestamp: '1d ago',
  },
];

export const INITIAL_LOST_FOUND: LostFoundItem[] = [
  {
    id: 'lf-1',
    type: 'Found',
    title: 'Black Sony WF-C500 Earbuds Case',
    location: 'Lecture Hall Complex — LH-204 (2nd row)',
    date: 'Today, 10:15 AM',
    description: 'Left under the desk after the DBMS lecture. Handed safely to the LHC ground floor security desk.',
    contactHint: 'Claim at LHC Security Desk with earbuds pairing check',
  },
  {
    id: 'lf-2',
    type: 'Lost',
    title: 'Blue Insulated Bottle with "Robotics Club" Sticker',
    location: 'Sports Complex Basketball Court',
    date: 'Yesterday, 6:30 PM',
    description: '750ml matte navy bottle left near the bleachers. Has a small dent near the base.',
    contactHint: 'Comment or ping @meera.mech if spotted',
  },
  {
    id: 'lf-3',
    type: 'Found',
    title: 'Casio fx-991EX Scientific Calculator',
    location: 'Central Library Floor 2 Reading Table',
    date: '2 days ago',
    description: 'Has initials "S.R." written lightly on the back cover.',
    contactHint: 'Available at Library Issue Counter #2',
  },
];

export const INITIAL_IDEAS: CampusIdea[] = [
  {
    id: 'idea-1',
    title: 'Real-time seat availability indicator for Central Library floors',
    description:
      'Simple entry/exit counter or Wi-Fi density indicator on DLink so students don’t walk across campus during exams only to find zero desks free.',
    category: 'Tech & Wi-Fi',
    votes: 196,
    status: 'In Progress',
    isAnonymous: false,
    author: STUDENTS[0],
    timestamp: '3d ago',
  },
  {
    id: 'idea-2',
    title: 'Bicycle sharing rack between North Hostels and Academic Block',
    description: '20 docked campus cycles with student ID tap to cut the morning walk from 14 minutes to 4 minutes.',
    category: 'Sustainability',
    votes: 148,
    status: 'Under Review',
    isAnonymous: true,
    timestamp: '5d ago',
  },
  {
    id: 'idea-3',
    title: 'Add 15-minute quiet power-nap pods in the Student Activity Center',
    description: 'Day scholars with 3-hour gaps between labs need somewhere peaceful to rest besides lecture hall benches.',
    category: 'Campus Life',
    votes: 112,
    status: 'Submitted',
    isAnonymous: true,
    timestamp: '1w ago',
  },
  {
    id: 'idea-4',
    title: 'Transparent daily hostel mess menu + feedback poll',
    description: 'Publish weekly menu + quick thumbs-up/down dish ratings so mess committee sees real student preferences.',
    category: 'Food & Hostels',
    votes: 234,
    status: 'Implemented',
    isAnonymous: false,
    author: STUDENTS[4],
    timestamp: '2w ago',
  },
];

export const INITIAL_EVENTS: CampusEvent[] = [
  {
    id: 'ev-1',
    title: 'DLink Builders & Design Jam 2026',
    category: 'Competition',
    dateLabel: 'Sat, Dec 6 • 10:00 AM',
    countdown: 'In 5 days',
    location: 'Innovation Auditorium',
    organizer: 'Product & Tech Collective',
    description: 'Design and prototype a micro-tool that solves an everyday campus friction point in 6 hours. Free lunch + mentor feedback.',
    interestedCount: 164,
    interested: true,
  },
  {
    id: 'ev-2',
    title: 'Acoustic Night & Open Mic Under the Stars',
    category: 'Cultural',
    dateLabel: 'Fri, Dec 5 • 7:00 PM',
    countdown: 'In 4 days',
    location: 'Amphitheatre Lawn',
    organizer: 'Music & Lit Society',
    description: 'Bring poetry, indie covers, stand-up, or just fairy lights and hot chocolate with friends.',
    interestedCount: 229,
  },
  {
    id: 'ev-3',
    title: 'Systems & Internships: Senior Panel Q&A',
    category: 'Workshop',
    dateLabel: 'Wed, Dec 3 • 5:30 PM',
    countdown: 'In 2 days',
    location: 'Seminar Hall B',
    organizer: 'ACM Student Chapter',
    description: 'Honest breakdown of resume reviews, cold emails, and technical interviews by 4th-year interns.',
    interestedCount: 118,
  },
];

export const INITIAL_OPEN_MIC: OpenMicEntry[] = [
  {
    id: 'om-1',
    kind: 'Poetry',
    title: '3 AM at the Hostel Corridor',
    content:
      'Kettle humming like a distant train,\nnotes scattered beside cold instant coffee,\none friend asleep on a borrowed hoodie,\nand somehow we still call this home.',
    isAnonymous: true,
    likes: 91,
    timestamp: '3h ago',
  },
  {
    id: 'om-2',
    kind: 'Photography',
    title: 'Monsoon Reflections Outside Main Gate',
    content: 'Shot on a 50mm f/1.8 right after evening lab let out.',
    imageUrl:
      'https://images.unsplash.com/photo-1523050854058-8df90110c9f1?auto=format&fit=crop&w=1000&q=80',
    isAnonymous: false,
    author: STUDENTS[0],
    likes: 127,
    timestamp: '1d ago',
  },
];

export const INITIAL_NOTIFICATIONS: AppNotification[] = [
  {
    id: 'not-1',
    category: 'Helpful Answers',
    title: 'Your answer in Doubt Corner got 5 new upvotes',
    body: 'Students found your explanation on "Red-Black vs AVL Trees" helpful.',
    timestamp: '12m ago',
    read: false,
    targetSection: 'study-hub',
  },
  {
    id: 'not-2',
    category: 'Comments',
    title: 'New reply on an anonymous confession you commented on',
    body: 'An Anonymous Student replied in "The quiet corner on Library Floor 3 saved my semester".',
    timestamp: '28m ago',
    read: false,
    targetSection: 'community',
  },
  {
    id: 'not-3',
    category: 'Polls',
    title: 'Poll milestone: 300+ campus votes',
    body: '"Best late-night canteen schedule during exam weeks?" is trending #1 on campus.',
    timestamp: '1h ago',
    read: false,
    targetSection: 'community',
  },
  {
    id: 'not-4',
    category: 'Events',
    title: 'Event reminder: Systems & Internships Panel',
    body: 'Starts in 2 days at Seminar Hall B (5:30 PM).',
    timestamp: '3h ago',
    read: true,
    targetSection: 'utilities',
  },
  {
    id: 'not-5',
    category: 'Teams',
    title: 'New hackathon team looking for TypeScript / React',
    body: 'Kabir Nair posted "Campus Shuttle Live ETA App" in Find Your Team.',
    timestamp: '5h ago',
    read: true,
    targetSection: 'utilities',
  },
];

export const INITIAL_REPORTS: ModerationReport[] = [
  {
    id: 'rep-1',
    targetType: 'Post',
    targetId: 'post-flag-1',
    targetSnippet: 'Anonymous post naming a specific hostel room number in a complaint...',
    reason: 'Potential doxxing / private room details',
    reportedAt: '18m ago',
    status: 'Pending',
    isAnonymousTarget: true,
  },
  {
    id: 'rep-2',
    targetType: 'Comment',
    targetId: 'c-flag-2',
    targetSnippet: 'Aggressive personal insult in exam discussion thread',
    reason: 'Harassment / disrespectful conduct',
    reportedAt: '1h ago',
    status: 'Pending',
    isAnonymousTarget: true,
  },
  {
    id: 'rep-3',
    targetType: 'Post',
    targetId: 'post-flag-3',
    targetSnippet: 'Promotional link for off-campus ticket reselling',
    reason: 'Spam / unverified external solicitation',
    reportedAt: 'Yesterday',
    status: 'Resolved',
    isAnonymousTarget: false,
  },
];

export const CAMPUS_MOOD_BASE: Record<CampusMood, number> = {
  Happy: 142,
  Excited: 98,
  Chill: 176,
  Tired: 121,
  Stressed: 84,
  Motivated: 165,
};

export const BINGO_TILES = [
  'Missed the 8:30 AM shuttle by 10 seconds',
  'Survived solely on Maggi & chai',
  'Asked "is this coming in the exam?"',
  'Studied on Library Floor 3',
  'Fell asleep in a back-row lecture',
  'Found a random pen that writes great',
  'Joined a club for the free pizza',
  'Debugged a semicolon for 40 mins',
  'Pretended to check phone in hallway',
  'Got caught in sudden campus rain',
  'Borrowed a charger from a stranger',
  'Submitted an assignment at 11:58 PM',
  'Argued about mess food quality',
  'Pulled an all-nighter before labs',
  'Took a sunset photo near main quad',
  'Helped a junior with course advice',
];

export const DAILY_CHALLENGES = [
  { id: 'ch-1', title: 'Answer today’s Question of the Day', points: 25, category: 'Fun Zone' },
  { id: 'ch-2', title: 'Vote in a College Poll Battle', points: 15, category: 'Community' },
  { id: 'ch-3', title: 'Upvote or answer 1 Study Hub doubt', points: 30, category: 'Study Hub' },
  { id: 'ch-4', title: 'Check in with today’s Campus Mood', points: 10, category: 'Engagement' },
];

export const CAMPUS_EXCHANGE_ITEMS = [
  {
    id: 'ex-1',
    title: 'CLRS Introduction to Algorithms (4th Ed, Clean Copy)',
    type: 'Swap / Borrow',
    condition: 'Like New',
    owner: 'Kabir Nair',
    note: 'Happy to lend for the semester or swap for a Computer Networks text.',
  },
  {
    id: 'ex-2',
    title: 'Arduino Uno + Breadboard + Jumper Kit',
    type: 'Lend for Mini-Project',
    condition: 'Working',
    owner: 'Rohan Kulkarni',
    note: 'Available after Dec 10 once our IoT demo wraps up.',
  },
  {
    id: 'ex-3',
    title: 'Engineering Drawing Mini-Drafter & Tube',
    type: 'Free Pass-On',
    condition: 'Good',
    owner: 'Meera Joshi',
    note: 'Free for any 1st-year student! Pick up near Mechanical Block.',
  },
];

export const SKILL_DIRECTORY = [
  {
    id: 'sk-1',
    student: STUDENTS[0],
    primarySkill: 'UI/UX & Design',
    skills: ['Figma', 'Prototyping', 'Design Systems', 'Illustration'],
    availability: 'Open for hackathons & club posters',
  },
  {
    id: 'sk-2',
    student: STUDENTS[1],
    primarySkill: 'Programming & Hardware',
    skills: ['Embedded C', 'ESP32', 'PCB Layout', 'Python'],
    availability: 'Available for robotics & IoT collabs',
  },
  {
    id: 'sk-3',
    student: STUDENTS[2],
    primarySkill: 'Writing & Public Speaking',
    skills: ['Technical Writing', 'Debating', 'Editing', 'Storytelling'],
    availability: 'Happy to review pitch decks & essays',
  },
  {
    id: 'sk-4',
    student: STUDENTS[3],
    primarySkill: 'Programming & ML',
    skills: ['PyTorch', 'FastAPI', 'TypeScript', 'Data Viz'],
    availability: 'Mentoring 1st/2nd years on weekend projects',
  },
];

export const TRENDING_TOPICS = [
  { tag: '#CanteenTill1AM', posts: 48, trend: 'up' },
  { tag: '#LibraryFloor3', posts: 39, trend: 'up' },
  { tag: '#MidsemSurvival', posts: 64, trend: 'hot' },
  { tag: '#BuildersJam2026', posts: 27, trend: 'up' },
  { tag: '#ShuttleGraceWindow', posts: 52, trend: 'hot' },
];
