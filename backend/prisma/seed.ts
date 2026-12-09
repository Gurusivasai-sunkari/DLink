import { PrismaClient, CommunityCategory, KeywordSeverity } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Repeatable, idempotent development seed script for SRM AP DLink.
 * Uses upsert/skipDuplicates so re-running never creates duplicate records.
 */
async function main() {
  console.log('[seed] Seeding SRM AP DLink development data...');

  const communities: Array<{
    name: string;
    description: string;
    category: CommunityCategory;
    rules: string[];
  }> = [
    {
      name: 'CSE — Computer Science',
      description: 'SRM AP Computer Science hub for coding labs, hackathons, and course discussions.',
      category: 'DEPARTMENT',
      rules: ['Keep academic discussions respectful.', 'Do not share graded assignment solutions.'],
    },
    {
      name: 'ECE — Electronics & VLSI',
      description: 'Embedded systems, Verilog, IoT hardware kits, and lab project collaboration.',
      category: 'DEPARTMENT',
      rules: ['Tag component requests clearly.'],
    },
    {
      name: 'Vedavati & Ganga Hostels',
      description: 'Mess updates, shuttle timings, and everyday hostel life at SRM AP.',
      category: 'HOSTEL',
      rules: ['Never post room numbers or private student details.'],
    },
    {
      name: 'Placement Preparation',
      description: 'DSA sheets, mock interviews, resume critiques, and internship experiences.',
      category: 'INTEREST',
      rules: ['Verify OA/company details before posting.'],
    },
    {
      name: 'SRM AP Shutterbugs',
      description: 'Campus sunsets, photowalks, and visual storytelling around Amaravati.',
      category: 'CLUB',
      rules: ['Credit photographers when reposting.'],
    },
  ];

  for (const c of communities) {
    await prisma.community.upsert({
      where: { name: c.name },
      update: { description: c.description, category: c.category, rules: c.rules },
      create: c,
    });
  }

  const defaultKeywords: Array<{ word: string; category: string; severity: KeywordSeverity }> = [
    { word: 'doxx', category: 'doxxing', severity: 'HIGH' },
    { word: 'room number', category: 'doxxing', severity: 'HIGH' },
    { word: 'phone leak', category: 'doxxing', severity: 'HIGH' },
    { word: 'harass', category: 'harassment', severity: 'MEDIUM' },
    { word: 'scam link', category: 'spam', severity: 'MEDIUM' },
  ];

  for (const kw of defaultKeywords) {
    await prisma.moderationKeyword.upsert({
      where: { word: kw.word },
      update: {},
      create: { ...kw, isEnabled: true },
    });
  }

  const events = [
    {
      id: 'seed-ev-1',
      title: 'SRM AP Builders & Design Jam 2026',
      description: '6-hour campus product & prototype hackathon with mentor feedback.',
      date: '2026-12-12',
      time: '10:00 AM – 4:00 PM',
      venue: 'Innovation Auditorium',
      category: 'Competition',
      organizer: 'Product & Tech Collective',
    },
    {
      id: 'seed-ev-2',
      title: 'Acoustic Night & Open Mic Under the Stars',
      description: 'Poetry, indie covers, and stand-up at Amphitheatre Lawn.',
      date: '2026-12-12',
      time: '7:00 PM – 9:30 PM',
      venue: 'Amphitheatre Lawn',
      category: 'Cultural',
      organizer: 'Music & Lit Society',
    },
    {
      id: 'seed-ev-3',
      title: 'Systems & Internships: Senior Panel Q&A',
      description: 'Resume reviews and technical interview breakdown by 4th-year interns.',
      date: '2026-12-15',
      time: '5:30 PM – 7:00 PM',
      venue: 'Seminar Hall B',
      category: 'Academic',
      organizer: 'ACM Student Chapter',
    },
  ];

  for (const ev of events) {
    await prisma.campusEvent.upsert({
      where: { id: ev.id },
      update: ev,
      create: ev,
    });
  }

  console.log('[seed] Completed successfully.');
}

main()
  .catch((err) => {
    console.error('[seed] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
