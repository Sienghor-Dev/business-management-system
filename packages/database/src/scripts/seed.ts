import { eq } from 'drizzle-orm';
import { createDb } from '../client';
import { seedPlatformCatalog } from '../seed/platform';
import { platformAdmins, user } from '../schema/index';

const url = process.env.DATABASE_URL ?? 'postgres://postgres@localhost:54329/bms';
const { db, close } = createDb(url, { max: 1 });
try {
  await db.transaction(async (tx) => {
    await seedPlatformCatalog(tx);
    // Promote an existing, registered user to platform super admin.
    const adminEmail = process.env.PLATFORM_ADMIN_EMAIL;
    if (adminEmail) {
      const [u] = await tx.select({ id: user.id }).from(user).where(eq(user.email, adminEmail.toLowerCase()));
      if (u) {
        await tx.insert(platformAdmins).values({ userId: u.id, role: 'super_admin' }).onConflictDoNothing();
        console.log(`Platform admin granted to ${adminEmail}`);
      } else {
        console.warn(`PLATFORM_ADMIN_EMAIL ${adminEmail} has not registered yet — register first, then re-run the seed.`);
      }
    }
  });
  console.log('Platform catalog seeded');
} finally {
  await close();
}
