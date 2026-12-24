import { Prisma } from '@prisma/client'
import { prisma } from '../config/db'

// db-sync 13.7.2.1 and later replace the `epoch` table with a view that adds up blocks on every read. These reads use
// `block` and `epoch_param` instead, which are the same before and after that change.

/** The newest epoch, as a scalar subquery. */
export const newestEpochNo = Prisma.sql`(SELECT max(epoch_no) FROM block)`

export async function fetchNewestEpochNo(): Promise<number> {
    // Not prisma.block.aggregate: its OFFSET keeps PostgreSQL from using the index, so it reads every block.
    const [newest] = await prisma.$queryRaw<{ no: number | null }[]>`SELECT ${newestEpochNo} AS no`
    return newest.no ?? 0
}

/**
 * Rows (no, start_time, end_time), one for each epoch that has an `epoch_param` row, which is every one since Shelley.
 * `epoch_param` names the first block of its epoch, and the block before that one ends the previous epoch. The newest
 * epoch ends, so far, with the newest block. db-sync does not enforce one `epoch_param` row per epoch, so only the
 * latest row counts.
 */
export const epochTimes = Prisma.sql`
    SELECT
        this_epoch.no,
        this_epoch.start_time,
        CASE WHEN this_epoch.no = newest.epoch_no THEN newest.time ELSE next_epoch.previous_end_time END AS end_time
    FROM (
        SELECT DISTINCT ON (ep.epoch_no) ep.epoch_no AS no, b.time AS start_time
        FROM epoch_param ep
        JOIN block b ON b.id = ep.block_id
        ORDER BY ep.epoch_no, ep.id DESC
    ) this_epoch
    LEFT JOIN (
        SELECT DISTINCT ON (ep.epoch_no) ep.epoch_no AS no, last_block.time AS previous_end_time
        FROM epoch_param ep
        JOIN block b ON b.id = ep.block_id
        JOIN block last_block ON last_block.id = b.previous_id
        ORDER BY ep.epoch_no, ep.id DESC
    ) next_epoch ON next_epoch.no = this_epoch.no + 1
    CROSS JOIN (SELECT epoch_no, time FROM block ORDER BY id DESC LIMIT 1) newest`

/** One row: the average length of an epoch, and the number and end time of the newest one. */
export const epochUtils = Prisma.sql`
    SELECT
        (newest.time - oldest.end_time) / (newest.epoch_no - oldest.epoch_no) AS epoch_duration,
        newest.epoch_no AS last_epoch_no,
        newest.time AS last_epoch_end_time
    FROM (SELECT epoch_no, time FROM block ORDER BY id DESC LIMIT 1) newest
    CROSS JOIN (
        SELECT epoch_no, max(time) AS end_time
        FROM block
        WHERE epoch_no = (SELECT min(epoch_no) FROM block)
        GROUP BY epoch_no
    ) oldest`
