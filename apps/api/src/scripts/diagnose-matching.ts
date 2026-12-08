/**
 * diagnose-matching.ts — matching smoke test.
 *
 * Read-only by default. Explains, for the most recent quote request,
 * which providers were assigned and, for every provider, which
 * matching rule includes or excludes them. Mirrors the hard filters
 * in `matching.repository.ts#findCandidates` (city, status 'active',
 * verificationStatus 'verified', offers the service, within the
 * city's radius of the job) plus the rating gate in `isEligible`.
 *
 * USAGE (from the repo root)
 *
 *   npm run diagnose:matching --workspace=apps/api
 *       Diagnose the latest quote request.
 *
 *   npm run diagnose:matching --workspace=apps/api -- REF-JB00011
 *       Diagnose a specific request by refNumber.
 *
 *   npm run diagnose:matching --workspace=apps/api -- REF-JB00011 --rerun
 *       Also enqueue a fresh `matching.distribute_lead` job for it,
 *       which the worker picks up (the worker must be running). Safe
 *       to repeat: matching skips providers already holding a live
 *       assignment on the item.
 */

import { MINIMUM_ACCEPTABLE_RATING } from '@businessplus/shared-config';
import { Types } from 'mongoose';

import { connectDatabase, disconnectDatabase } from '../config/database';
import { City } from '../shared/models/City.model';
import { LeadAssignment } from '../shared/models/LeadAssignment.model';
import { ProviderProfile } from '../shared/models/ProviderProfile.model';
import { QuoteRequest } from '../shared/models/QuoteRequest.model';
import { User } from '../shared/models/User.model';
import { closeQueues, enqueue } from '../shared/queue/bullmq-producer';

interface LeanItem {
  id: string;
  service: { serviceId: Types.ObjectId; serviceName: string };
}

interface LeanQuoteRequest {
  _id: Types.ObjectId;
  refNumber: string;
  status: string;
  cityId: Types.ObjectId;
  createdAt: Date;
  address: { geoPoint: { coordinates: [number, number] } };
  items: LeanItem[];
}

interface LeanProfile {
  userId: Types.ObjectId;
  cityId: Types.ObjectId;
  status: string;
  verificationStatus: string;
  services: Types.ObjectId[];
  location: { coordinates: [number, number] };
  serviceRadiusKm: number | null;
  rating: number;
  ratingCount: number;
}

interface LeanAssignment {
  itemId: Types.ObjectId;
  providerId: Types.ObjectId;
  state: string;
  rank: number;
}

function distanceKm(a: [number, number], b: [number, number]): number {
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const [lng1, lat1] = a;
  const [lng2, lat2] = b;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

function line(text = ''): void {
  process.stdout.write(`${text}\n`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const rerun = args.includes('--rerun');
  const refArg = args.find((a) => !a.startsWith('--'));

  await connectDatabase();

  const qr = await (refArg
    ? QuoteRequest.findOne({ refNumber: refArg })
    : QuoteRequest.findOne().sort({ createdAt: -1 })
  )
    .lean<LeanQuoteRequest>()
    .exec();

  if (qr === null) {
    line(refArg ? `No quote request with refNumber ${refArg}.` : 'No quote requests found.');
    return;
  }

  const city = await City.findById(qr.cityId)
    .select('name serviceRadiusKm')
    .lean<{ name: string; serviceRadiusKm: number }>()
    .exec();
  const radiusKm = city?.serviceRadiusKm ?? 0;

  line('='.repeat(72));
  line(`QUOTE REQUEST ${qr.refNumber}   status=${qr.status}   created=${qr.createdAt.toISOString()}`);
  line(`City: ${city?.name ?? 'MISSING CITY'}   matching radius: ${radiusKm} km`);
  line(`Job location [lng, lat]: ${JSON.stringify(qr.address.geoPoint.coordinates)}`);
  line('='.repeat(72));

  const assignments = await LeadAssignment.find({ quoteRequestId: qr._id })
    .select('itemId providerId state rank')
    .lean<LeanAssignment[]>()
    .exec();

  const profiles = await ProviderProfile.find({})
    .select(
      'userId cityId status verificationStatus services location serviceRadiusKm rating ratingCount',
    )
    .lean<LeanProfile[]>()
    .exec();

  const users = await User.find({ _id: { $in: profiles.map((p) => p.userId) } })
    .select('email name')
    .lean<{ _id: Types.ObjectId; email: string; name: string }[]>()
    .exec();
  const emailById = new Map(users.map((u) => [String(u._id), u.email]));

  for (const item of qr.items) {
    const itemAssignments = assignments.filter((a) => String(a.itemId) === item.id);
    line();
    line(`ITEM: ${item.service.serviceName}  (serviceId ${String(item.service.serviceId)})`);
    line(`  Assigned providers: ${itemAssignments.length}`);
    for (const a of itemAssignments.sort((x, y) => x.rank - y.rank)) {
      line(`    #${a.rank} ${emailById.get(String(a.providerId)) ?? String(a.providerId)}  state=${a.state}`);
    }

    line('  Provider check (every rule must be OK to be a candidate):');
    let eligibleCount = 0;
    for (const p of profiles) {
      const problems: string[] = [];
      if (String(p.cityId) !== String(qr.cityId)) problems.push('different city');
      if (p.status !== 'active') problems.push(`status=${p.status}`);
      if (p.verificationStatus !== 'verified') {
        problems.push(`verification=${p.verificationStatus}`);
      }
      if (!p.services.some((s) => String(s) === String(item.service.serviceId))) {
        problems.push('does not offer this service');
      }
      const km = distanceKm(qr.address.geoPoint.coordinates, p.location.coordinates);
      if (km > radiusKm) problems.push(`too far (${km.toFixed(1)} km > ${radiusKm} km)`);
      if (p.ratingCount > 0 && p.rating < MINIMUM_ACCEPTABLE_RATING) {
        problems.push(`rating ${p.rating} below minimum`);
      }

      if (problems.length === 0) eligibleCount += 1;
      const who = (emailById.get(String(p.userId)) ?? String(p.userId)).padEnd(28);
      line(`    ${who} ${problems.length === 0 ? `OK (${km.toFixed(1)} km)` : `EXCLUDED: ${problems.join(', ')}`}`);
    }

    line(`  => ${eligibleCount} eligible provider(s); up to 3 get the lead.`);
    if (eligibleCount > 0 && itemAssignments.length === 0) {
      line('  !! Eligible providers exist but nobody was assigned:');
      line('     the matching job never ran. Check that the API was restarted');
      line('     after the Redis change, then rerun with --rerun.');
    }
  }

  if (rerun) {
    const key = `match-rerun-${String(qr._id)}-${Date.now()}`;
    await enqueue(
      'matching.distribute_lead',
      { quoteRequestId: String(qr._id), itemIds: qr.items.map((i) => i.id) },
      { idempotencyKey: key },
    );
    line();
    line(`Enqueued matching job ${key}.`);
    line('Watch the worker terminal for matching.job.completed, then run this');
    line('script again without --rerun to see the new assignments.');
  }
}

main()
  .catch((err: unknown) => {
    process.stderr.write(`diagnose-matching failed: ${String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeQueues().catch(() => undefined);
    await disconnectDatabase().catch(() => undefined);
  });
