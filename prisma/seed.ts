import { Prisma, PrismaClient, WorkCategory } from '@prisma/client';

const prisma = new PrismaClient();

export const supervisorsSeedData = [
  {
    name: 'Arjun Mehta',
    role: 'Principal Technical Lead',
    specialization: 'Full-Stack Web & Performance Architecture',
    categories: [
      WorkCategory.WEBSITE_DEVELOPMENT,
      WorkCategory.DIGITAL_MARKETING,
      WorkCategory.CONTENT_WRITING,
    ],
    rating: 4.96,
    reviewsCount: 42,
    avatarUrl:
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
    status: 'Available',
    responseTime: 'Typically replies within 20 mins',
    email: 'arjun.mehta@supervisors.assignx.com',
    phone: '+91 98201 44520',
    bio: '11+ years directing web engineering and SaaS platforms. Manages execution, code quality, and delivery deadlines.',
    activeProjects: 4,
  },
  {
    name: 'Priya Sharma',
    role: 'Senior Mobile Engineering Lead',
    specialization: 'iOS / React Native & Security Compliance',
    categories: [WorkCategory.MOBILE_APP_DEVELOPMENT],
    rating: 4.98,
    reviewsCount: 38,
    avatarUrl:
      'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&auto=format&fit=crop&q=80',
    status: 'Available',
    responseTime: 'Typically replies within 30 mins',
    email: 'priya.sharma@supervisors.assignx.com',
    phone: '+91 98450 11239',
    bio: 'Specialist in fintech systems and mobile apps with strict data confidentiality standards.',
    activeProjects: 3,
  },
  {
    name: 'Rohan Varma',
    role: 'Head of Product Design & Systems',
    specialization: 'Enterprise Design Systems & UI/UX Strategy',
    categories: [WorkCategory.UI_UX_DESIGN],
    rating: 4.92,
    reviewsCount: 29,
    avatarUrl:
      'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
    status: 'Busy',
    responseTime: 'Typically replies within 1 hour',
    email: 'rohan.varma@supervisors.assignx.com',
    phone: '+91 99104 88301',
    bio: 'Coordinates design sprints, micro-interactions, Figma component libraries, and user research.',
    activeProjects: 5,
  },
  {
    name: 'Ananya Iyer',
    role: 'DevOps & Cloud Systems Architect',
    specialization: 'AWS Infrastructure, CI/CD & Kubernetes',
    categories: [WorkCategory.AI_AUTOMATION, WorkCategory.OTHER],
    rating: 4.95,
    reviewsCount: 24,
    avatarUrl:
      'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=150&auto=format&fit=crop&q=80',
    status: 'Available',
    responseTime: 'Typically replies within 45 mins',
    email: 'ananya.iyer@supervisors.assignx.com',
    phone: '+91 98330 45192',
    bio: 'Manages multi-region cloud migrations, serverless workflows, and zero-downtime deployments.',
    activeProjects: 2,
  },
  {
    name: 'Vikram Sen',
    role: 'Creative & Brand Strategist',
    specialization: 'Visual Identity, Marketing Collateral & Motion',
    categories: [WorkCategory.VIDEO_EDITING, WorkCategory.GRAPHIC_DESIGN],
    rating: 4.91,
    reviewsCount: 31,
    avatarUrl:
      'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80',
    status: 'In Meeting',
    responseTime: 'Typically replies within 2 hours',
    email: 'vikram.sen@supervisors.assignx.com',
    phone: '+91 98112 77410',
    bio: 'Oversees visual designers and copywriters to ensure unified high-end brand execution.',
    activeProjects: 3,
  },
];

export async function seedSupervisors(client: Prisma.TransactionClient = prisma) {
  for (const supervisor of supervisorsSeedData) {
    const existing = await client.supervisor.findFirst({
      where: { email: supervisor.email },
    });

    if (!existing) {
      await client.supervisor.create({
        data: supervisor,
      });
      console.log(`Created supervisor: ${supervisor.name}`);
    } else {
      await client.supervisor.update({
        where: { id: existing.id },
        data: supervisor,
      });
      console.log(`Updated supervisor: ${supervisor.name}`);
    }
  }
}

async function main() {
  console.log('Seeding initial supervisors...');
  await seedSupervisors();
  console.log('Supervisors seeded successfully.');
}

if (require.main === module) {
  main()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}

