import { describe, expect, it } from 'vitest';
import {
  FULL_OBJECT_ACCESS,
  NO_OBJECT_ACCESS,
  normalizeObjectPermission,
  OBJECT_ACTIONS,
  type ObjectPermissionFlags,
  setObjectPermission,
  updateObjectPermissionsSchema,
} from './permissions';

const flags = (read: boolean, create: boolean, edit: boolean, del: boolean) => ({
  read,
  create,
  edit,
  delete: del,
});

/** The rules the database check constraints enforce. */
function isValid(f: ObjectPermissionFlags): boolean {
  return (f.read || !(f.create || f.edit || f.delete)) && (f.edit || !f.delete);
}

/** All 16 combinations of the four flags. */
const ALL_COMBINATIONS = Array.from({ length: 16 }, (_, i) =>
  flags(!!(i & 1), !!(i & 2), !!(i & 4), !!(i & 8)),
);

describe('normalizeObjectPermission (grant what is missing)', () => {
  it.each([
    ['create → read', flags(false, true, false, false), flags(true, true, false, false)],
    ['edit → read', flags(false, false, true, false), flags(true, false, true, false)],
    ['delete → edit + read', flags(false, false, false, true), flags(true, false, true, true)],
    ['nothing stays nothing', flags(false, false, false, false), flags(false, false, false, false)],
    ['read only stays', flags(true, false, false, false), flags(true, false, false, false)],
    [
      'create without edit is allowed',
      flags(true, true, false, false),
      flags(true, true, false, false),
    ],
  ])('%s', (_, input, expected) => {
    expect(normalizeObjectPermission(input)).toEqual(expected);
  });

  it('always returns a valid row and never removes a granted permission', () => {
    for (const input of ALL_COMBINATIONS) {
      const out = normalizeObjectPermission(input);
      expect(isValid(out)).toBe(true);
      for (const action of OBJECT_ACTIONS) {
        if (input[action]) expect(out[action]).toBe(true);
      }
    }
  });
});

describe('setObjectPermission (one click in the matrix)', () => {
  describe('turning ON (forward)', () => {
    it('create → also read', () => {
      expect(setObjectPermission(NO_OBJECT_ACCESS, 'create', true)).toEqual(
        flags(true, true, false, false),
      );
    });
    it('edit → also read', () => {
      expect(setObjectPermission(NO_OBJECT_ACCESS, 'edit', true)).toEqual(
        flags(true, false, true, false),
      );
    });
    it('delete → also edit and read', () => {
      expect(setObjectPermission(NO_OBJECT_ACCESS, 'delete', true)).toEqual(
        flags(true, false, true, true),
      );
    });
    it('read → only read', () => {
      expect(setObjectPermission(NO_OBJECT_ACCESS, 'read', true)).toEqual(
        flags(true, false, false, false),
      );
    });
  });

  describe('turning OFF (reverse)', () => {
    it('read ✘ → create, edit and delete all ✘', () => {
      expect(setObjectPermission(FULL_OBJECT_ACCESS, 'read', false)).toEqual(NO_OBJECT_ACCESS);
    });
    it('edit ✘ → delete ✘ (create and read stay)', () => {
      expect(setObjectPermission(FULL_OBJECT_ACCESS, 'edit', false)).toEqual(
        flags(true, true, false, false),
      );
    });
    it('delete ✘ → only delete changes', () => {
      expect(setObjectPermission(FULL_OBJECT_ACCESS, 'delete', false)).toEqual(
        flags(true, true, true, false),
      );
    });
    it('create ✘ → only create changes', () => {
      expect(setObjectPermission(FULL_OBJECT_ACCESS, 'create', false)).toEqual(
        flags(true, false, true, true),
      );
    });
  });

  it('keeps every valid row valid, for every action and value', () => {
    for (const start of ALL_COMBINATIONS.filter(isValid)) {
      for (const action of OBJECT_ACTIONS) {
        for (const value of [true, false]) {
          const out = setObjectPermission(start, action, value);
          expect(isValid(out)).toBe(true);
          expect(out[action]).toBe(value);
        }
      }
    }
  });

  it('does not mutate its input', () => {
    const input = flags(true, true, true, true);
    setObjectPermission(input, 'read', false);
    expect(input).toEqual(FULL_OBJECT_ACCESS);
  });
});

describe('updateObjectPermissionsSchema', () => {
  const row = {
    objectId: '01890a5d-ac96-774b-bcce-b302099a8057',
    read: true,
    create: false,
    edit: false,
    delete: false,
  };

  it('accepts a list of rows', () => {
    expect(updateObjectPermissionsSchema.parse({ permissions: [row] })).toEqual({
      permissions: [row],
    });
  });

  it.each([
    [{ permissions: [{ ...row, objectId: 'x' }] }],
    [{ permissions: [{ ...row, read: 'yes' }] }],
    [{ permissions: [{ ...row, extra: true }] }],
    [{ permissions: [{ objectId: row.objectId }] }],
    [{}],
  ])('rejects %j', (body) => {
    expect(updateObjectPermissionsSchema.safeParse(body).success).toBe(false);
  });
});
