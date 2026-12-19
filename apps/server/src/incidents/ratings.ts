import type { Db } from "../database/postgres.js";
import type { Rating } from "./incident.js";

export class Ratings {
  constructor(private readonly db: Db) {}

  /** Applies only to the report the operator read: false if there is another one by now. */
  async rate(id: number, attempt: number, rating: Rating): Promise<boolean> {
    const { rows } = await this.db.query(
      `UPDATE incident SET rating = $3, updated_at = now()
       WHERE id = $1 AND attempts = $2 AND report IS NOT NULL RETURNING id`,
      [id, attempt, rating],
    );
    return rows.length > 0;
  }
}
