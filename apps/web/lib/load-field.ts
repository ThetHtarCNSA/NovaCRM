import type { FieldDetail, ObjectSummary, ProfileSummary } from '@novacrm/shared';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { masterDetailChildren, type RollUpChild } from './field-form';
import { loadObject } from './load-object';
import { apiGet, ServerApiError } from './server-api';

/**
 * GET /metadata/objects/:apiName/fields/:fieldApiName for a Setup page; an
 * unknown object or field shows the 404 page. Cached per request.
 */
export const loadField = cache(
  async (objectApiName: string, fieldApiName: string, locale: string): Promise<FieldDetail> => {
    try {
      return await apiGet<FieldDetail>(
        `/metadata/objects/${encodeURIComponent(objectApiName)}/fields/${encodeURIComponent(fieldApiName)}`,
        locale,
      );
    } catch (error) {
      if (error instanceof ServerApiError && error.status === 404) notFound();
      throw error;
    }
  },
);

/** Every object (lookup / master-detail targets, related object names). */
export const loadObjects = cache((locale: string): Promise<ObjectSummary[]> =>
  apiGet<ObjectSummary[]>('/metadata/objects', locale),
);

/**
 * What the New / Edit field pages need besides the object: every object,
 * the profiles (step 3) and the master-detail children with their fields
 * (roll-up summary).
 */
export async function loadWizardData(objectApiName: string, locale: string) {
  const object = await loadObject(objectApiName, locale);
  const [objects, profiles, rollUpChildren] = await Promise.all([
    loadObjects(locale),
    apiGet<ProfileSummary[]>('/profiles', locale),
    Promise.all(
      masterDetailChildren(object).map(async (c): Promise<RollUpChild> => {
        const child = await loadObject(c.objectApiName, locale);
        return {
          id: child.id,
          apiName: child.apiName,
          labelJa: child.labelJa,
          labelEn: child.labelEn,
          fields: child.fields,
        };
      }),
    ),
  ]);
  return { object, objects, profiles, rollUpChildren };
}
