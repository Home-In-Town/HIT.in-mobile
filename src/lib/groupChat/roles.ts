// Group member roles, one place. Previously the role sheet carried an inline list
// whose picker value was 'picker_site_visit'; the backend enum is
// 'picker/site_visit' (with a slash), so assigning Picker always came back 400 and
// the role never changed. Legal Team is new and separate from Support Team.
export const GROUP_ROLE_OPTIONS = [
  { role: 'sales_manager', label: 'Sales Manager' },
  { role: 'picker/site_visit', label: 'Picker / Site Visit' },
  { role: 'support_team', label: 'Support Team' },
  { role: 'legal_team', label: 'Legal Team' },
  { role: 'banking_team', label: 'Banking Team' },
] as const;

export type GroupRoleValue = typeof GROUP_ROLE_OPTIONS[number]['role'];

type MemberLike = { user: { id: string }; groupRole?: string | null };

/**
 * Members whose RESOLVED role is `role`. memberRoles holds optimistic overrides
 * made in this session (an entry of null means "role cleared"), so it wins over
 * the server's groupRole whenever the key exists.
 */
export function membersWithRole<M extends MemberLike>(
  members: M[],
  memberRoles: Record<string, string | null | undefined>,
  role: string,
): M[] {
  return members.filter(m => {
    const override = memberRoles[m.user.id];
    return (override !== undefined ? override : m.groupRole || null) === role;
  });
}

/** Display label for a stored role. Previously `role.replace(/_/g, ' ')`, which printed 'picker/site visit'. */
export function groupRoleLabel(role: string): string {
  return GROUP_ROLE_OPTIONS.find(o => o.role === role)?.label ?? role.replace(/_/g, ' ');
}