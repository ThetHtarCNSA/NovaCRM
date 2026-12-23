/**
 * Sections of the record page that later milestones build (prototype
 * "Record detail"): related lists (M5, from describe.childRelationships),
 * field history (M5, record_history), notes and activity (M6). Hidden until
 * then: flip SHOW_UNBUILT_SECTIONS only to work on their layout.
 */
export const SHOW_UNBUILT_SECTIONS = false;

export const UNBUILT_SECTIONS = ['relatedLists', 'fieldHistory', 'notes', 'activity'] as const;

export function UnbuiltSections() {
  if (!SHOW_UNBUILT_SECTIONS) return null;
  return (
    <>
      {UNBUILT_SECTIONS.map((section) => (
        <section key={section} data-section={section} hidden />
      ))}
    </>
  );
}
