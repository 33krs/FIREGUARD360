/** The part of an `expo-sqlite` database the copy uses. */
export interface CopyStatements {
  runAsync(sql: string, params: string[]): Promise<unknown>;
  getFirstAsync<Row>(sql: string, params: string[]): Promise<Row | null>;
  getAllAsync<Row>(sql: string, params: string[]): Promise<Row[]>;
}
