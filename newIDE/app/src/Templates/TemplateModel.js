// @flow
/**
 * A template is a reusable set of GDevelop content (objects with their
 * behaviors, variables, resources and optionally events) that can be inserted
 * into any scene of any project.
 *
 * Templates are stored on the device only and never require a connection or an
 * account.
 */

export type TemplateObject = {|
  /** Name of the object when the template was saved. */
  name: string,
  /** Type of the object (for example "Sprite" or "TextObject::Text"). */
  type: string,
  /** The serialized object, as written by GDevelop in projects. */
  object: Object,
|};

export type ObjectTemplate = {|
  id: string,
  name: string,
  description: string,
  category: string,
  tags: Array<string>,
  /** Objects to create in the scene, with their content and behaviors. */
  objects: Array<TemplateObject>,
  /** Resources used by the objects (images, sounds, fonts...). */
  resources: Array<Object>,
  /** Events (serialized) added to the scene events when the template is inserted. */
  events?: ?Array<Object>,
  /** Variables added to the scene variables when the template is inserted. */
  sceneVariables?: ?Array<Object>,
  /** True for templates shipped with the application. */
  isBuiltIn?: boolean,
  createdAt: number,
  updatedAt: number,
|};

export const TEMPLATE_CATEGORIES = [
  'Player',
  'Controls',
  'Gameplay',
  'Physics',
  'Interface',
  'Other',
];

const isObjectTemplate = (value: any): boolean => {
  if (!value || typeof value !== 'object') return false;
  if (typeof value.name !== 'string' || !value.name.trim()) return false;
  if (!Array.isArray(value.objects)) return false;
  return true;
};

export const sanitizeTemplateForImport = (raw: any): ?ObjectTemplate => {
  if (!isObjectTemplate(raw)) return null;

  const objects = (Array.isArray(raw.objects) ? raw.objects : [])
    .filter(
      (templateObject: any) =>
        templateObject &&
        typeof templateObject.name === 'string' &&
        typeof templateObject.type === 'string' &&
        templateObject.object &&
        typeof templateObject.object === 'object'
    )
    .map((templateObject: any) => ({
      name: templateObject.name,
      type: templateObject.type,
      object: templateObject.object,
    }));

  if (!objects.length) return null;

  const now = Date.now();
  return {
    id:
      typeof raw.id === 'string' && raw.id
        ? raw.id
        : `template-${now}-${Math.random()
            .toString(36)
            .slice(2, 8)}`,
    name: String(raw.name).slice(0, 120),
    description:
      typeof raw.description === 'string' ? raw.description.slice(0, 2000) : '',
    category:
      typeof raw.category === 'string' && raw.category
        ? raw.category.slice(0, 60)
        : 'Other',
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter(tag => typeof tag === 'string').slice(0, 20)
      : [],
    objects,
    resources: Array.isArray(raw.resources)
      ? raw.resources.filter(
          resource => !!resource && typeof resource === 'object'
        )
      : [],
    events: Array.isArray(raw.events) ? raw.events : null,
    sceneVariables: Array.isArray(raw.sceneVariables)
      ? raw.sceneVariables
      : null,
    isBuiltIn: false,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: now,
  };
};

export type TemplatePack = {|
  format: 'gdevelop-templates',
  version: 1,
  templates: Array<ObjectTemplate>,
|};

export const createTemplatePack = (
  templates: Array<ObjectTemplate>
): TemplatePack => ({
  format: 'gdevelop-templates',
  version: 1,
  templates,
});

export const readTemplatePack = (content: any): Array<ObjectTemplate> => {
  if (!content || typeof content !== 'object') return [];
  const rawTemplates = Array.isArray(content.templates)
    ? content.templates
    : [];
  return rawTemplates
    .map(sanitizeTemplateForImport)
    .filter(Boolean)
    .map(template => template);
};
