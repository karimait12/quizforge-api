export type FolderDeleteMode = 'unfile' | 'delete_sets';

/**
 * Folder deletion is safe by default: anything other than the explicit
 * 'delete_sets' value unfiles the folder's study sets (folder_id -> null)
 * instead of deleting them.
 */
export function parseFolderDeleteMode(value: string | null | undefined): FolderDeleteMode {
  return value === 'delete_sets' ? 'delete_sets' : 'unfile';
}
