// @flow
import BUILT_IN_TEMPLATES_LIST from './BuiltInTemplates';

describe('built-in templates', () => {
  it('contains the ten templates offered in the templates dialog', () => {
    expect(BUILT_IN_TEMPLATES_LIST).toHaveLength(11);
  });

  it('has unique ids and complete metadata', () => {
    const ids = BUILT_IN_TEMPLATES_LIST.map(template => template.id);
    expect(new Set(ids).size).toBe(ids.length);

    BUILT_IN_TEMPLATES_LIST.forEach(template => {
      expect(template.id).toMatch(/^builtin-/);
      expect(template.name.length).toBeGreaterThan(0);
      expect(template.description.length).toBeGreaterThan(0);
      expect(template.category.length).toBeGreaterThan(0);
      expect(template.isBuiltIn).toBe(true);
      expect(Array.isArray(template.tags)).toBe(true);
    });
  });

  it('only contains serializable object configurations', () => {
    BUILT_IN_TEMPLATES_LIST.forEach(template => {
      expect(template.objects.length).toBeGreaterThan(0);

      const objectNames = template.objects.map(object => object.name);
      expect(new Set(objectNames).size).toBe(objectNames.length);

      template.objects.forEach(objectTemplate => {
        expect(typeof objectTemplate.type).toBe('string');
        expect(objectTemplate.type.length).toBeGreaterThan(0);
        expect(objectTemplate.object.name).toBe(objectTemplate.name);
        expect(objectTemplate.object.type).toBe(objectTemplate.type);

        const behaviors = objectTemplate.object.behaviors || [];
        behaviors.forEach(behavior => {
          expect(typeof behavior.name).toBe('string');
          expect(behavior.name.length).toBeGreaterThan(0);
          expect(typeof behavior.type).toBe('string');
          expect(behavior.type).toContain('::');
        });
      });

      // A template is stored as JSON: it must not contain functions or cycles.
      expect(() => JSON.stringify(template)).not.toThrow();
      expect(JSON.parse(JSON.stringify(template)).objects).toHaveLength(
        template.objects.length
      );
    });
  });

  it('covers the requested template categories', () => {
    const ids = BUILT_IN_TEMPLATES_LIST.map(template => template.id);
    [
      'builtin-first-person-player',
      'builtin-third-person-player',
      'builtin-mobile-touch-controls',
      'builtin-static-physics-object',
      'builtin-interactable-object',
      'builtin-door-system',
      'builtin-collectible-object',
      'builtin-health-system',
      'builtin-dialogue-system',
      'builtin-horror-player-setup',
      'builtin-first-person-mobile-controls',
    ].forEach(expectedId => expect(ids).toContain(expectedId));
  });
});
