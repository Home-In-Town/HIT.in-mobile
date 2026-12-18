// Which inventory-card layout a message gets. Lifted out of MessageBubble so the
// rule is testable: previously it was two inline expressions (`cardProjectId`
// and `hasGroup`) whose result decided between the "Uploaded" and "Posted" card.

export type InventoryCardKind = 'uploaded' | 'posted';

// `project` is either the ObjectId string or the populated object (the backend
// populates `projectName slug media`). Same resolution MessageBubble used:
// string as-is, else _id / id of the object, else the room's project id.
export function cardProjectIdOf(project: any, roomProjectId = ''): string {
  return typeof project === 'string'
    ? project
    : String(project?._id || project?.id || roomProjectId || '');
}

// Uploaded = linked to a project that HAS a group (Join Group makes sense).
// Everything else is a Posted card with View Details only. `groupProjectIds` is
// optional: when absent every linked card is treated as having a group (the
// behaviour callers had before the set existed).
export function inventoryCardKind(cardProjectId: string, groupProjectIds?: Set<string>): InventoryCardKind {
  const hasGroup = !!cardProjectId && (groupProjectIds ? groupProjectIds.has(cardProjectId) : true);
  return hasGroup ? 'uploaded' : 'posted';
}
