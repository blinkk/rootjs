import {expect, test, vi} from 'vitest';

import * as schema from './schema.js';
import {
  validateArrayObject,
  validateArrayObjectsDeep,
  validateFields,
} from './validation.js';

test('validates string fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [schema.string({id: 'title'}), schema.string({id: 'description'})],
  });

  // Valid data.
  expect(
    validateFields({title: 'Hello', description: 'World'}, testSchema)
  ).toMatchInlineSnapshot('[]');

  // Invalid data - number instead of string.
  expect(validateFields({title: 123}, testSchema)).toMatchInlineSnapshot(`
    [
      {
        "expected": "string",
        "message": "Expected string, received number",
        "path": "title",
        "received": "number",
      },
    ]
  `);

  // Partial validation - only validate provided fields.
  expect(validateFields({title: 'Hello'}, testSchema)).toMatchInlineSnapshot(
    '[]'
  );

  // Null value is acceptable.
  expect(validateFields({title: null}, testSchema)).toMatchInlineSnapshot(`
    [
      {
        "expected": "string",
        "message": "Expected string, received null",
        "path": "title",
        "received": "null",
      },
    ]
  `);
});

test('validates number fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [schema.number({id: 'count'}), schema.number({id: 'price'})],
  });

  // Valid data.
  expect(
    validateFields({count: 42, price: 99.99}, testSchema)
  ).toMatchInlineSnapshot('[]');

  // Invalid data - string instead of number.
  expect(validateFields({count: '42'}, testSchema)).toMatchInlineSnapshot(`
    [
      {
        "expected": "number",
        "message": "Expected number, received string",
        "path": "count",
        "received": "string",
      },
    ]
  `);

  // Invalid data - NaN.
  expect(validateFields({count: NaN}, testSchema)).toMatchInlineSnapshot(`
    [
      {
        "expected": "number",
        "message": "Expected number, received nan",
        "path": "count",
        "received": "nan",
      },
    ]
  `);
});

test('validates boolean fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [
      schema.boolean({id: 'published'}),
      schema.boolean({id: 'featured'}),
    ],
  });

  // Valid data.
  expect(
    validateFields({published: true, featured: false}, testSchema)
  ).toMatchInlineSnapshot('[]');

  // Invalid data - string instead of boolean.
  expect(validateFields({published: 'true'}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "boolean",
          "message": "Expected boolean, received string",
          "path": "published",
          "received": "string",
        },
      ]
    `);
});

test('validates date and datetime fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [
      schema.date({id: 'publishDate'}),
      schema.datetime({id: 'createdAt'}),
    ],
  });

  // Valid data - Firestore timestamp format.
  expect(
    validateFields(
      {
        publishDate: {
          type: 'firestore/timestamp/1.0',
          seconds: 1763658000,
          nanoseconds: 0,
        },
        createdAt: {
          type: 'firestore/timestamp/1.0',
          seconds: 1763675872,
          nanoseconds: 777000000,
        },
      },
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // Valid data - minimal (type is optional).
  expect(
    validateFields(
      {
        publishDate: {
          seconds: 1763658000,
          nanoseconds: 0,
        },
      },
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // The date field stores a date string.
  expect(validateFields({publishDate: '2023-01-01'}, testSchema)).toEqual([]);
  expect(validateFields({publishDate: '2023-13-41'}, testSchema)).toHaveLength(
    1
  );
  expect(validateFields({createdAt: '2023-01-01'}, testSchema)).toHaveLength(1);

  // A timestamp can be epoch millis, which is how docs are read.
  expect(validateFields({createdAt: 1700000000000}, testSchema)).toEqual([]);
  expect(validateFields({createdAt: Infinity}, testSchema)).toHaveLength(1);

  // Invalid data - missing required fields.
  expect(
    validateFields({publishDate: {type: 'firestore/timestamp/1.0'}}, testSchema)
  ).toMatchInlineSnapshot(`
      [
        {
          "expected": "number",
          "message": "Required",
          "path": "publishDate.seconds",
          "received": "undefined",
        },
        {
          "expected": "number",
          "message": "Required",
          "path": "publishDate.nanoseconds",
          "received": "undefined",
        },
      ]
    `);
});

test('validates select fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [
      schema.select({
        id: 'category',
        options: ['news', 'blog', 'event'],
      }),
    ],
  });

  // Valid data.
  expect(validateFields({category: 'news'}, testSchema)).toMatchInlineSnapshot(
    '[]'
  );

  // Invalid data - number instead of string.
  expect(validateFields({category: 123}, testSchema)).toMatchInlineSnapshot(`
    [
      {
        "expected": "string",
        "message": "Expected string, received number",
        "path": "category",
        "received": "number",
      },
    ]
  `);
});

test('validates multiselect fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [
      schema.multiselect({
        id: 'tags',
        options: ['typescript', 'javascript', 'python'],
      }),
    ],
  });

  // Valid data.
  expect(
    validateFields({tags: ['typescript', 'javascript']}, testSchema)
  ).toMatchInlineSnapshot('[]');

  // Invalid data - string instead of array.
  expect(validateFields({tags: 'typescript'}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "array",
          "message": "Expected array, received string",
          "path": "tags",
          "received": "string",
        },
      ]
    `);

  // Invalid data - array with non-string items.
  expect(validateFields({tags: ['typescript', 123]}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "string",
          "message": "Expected string, received number",
          "path": "tags.1",
          "received": "number",
        },
      ]
    `);

  // Invalid data - multiselect formatted as an _array object. Multiselect
  // values are stored as a plain JSON array of strings, never the `_array`
  // object notation used for marshaled CMS arrays. The LLM edit prompt calls
  // this out, but guard against regressions here so AI write tools cannot
  // persist invalid shapes.
  expect(
    validateFields(
      {tags: {_array: ['k1', 'k2'], k1: 'typescript', k2: 'javascript'}},
      testSchema
    )
  ).toMatchInlineSnapshot(`
    [
      {
        "expected": "array",
        "message": "Expected array, received object",
        "path": "tags",
        "received": "object",
      },
    ]
  `);
});

test('validates image fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [schema.image({id: 'thumbnail'}), schema.image({id: 'hero'})],
  });

  // Valid data.
  expect(
    validateFields(
      {thumbnail: {src: '/image.jpg', alt: 'Alt text'}},
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // Valid data - without alt.
  expect(
    validateFields({thumbnail: {src: '/image.jpg'}}, testSchema)
  ).toMatchInlineSnapshot('[]');

  // Invalid data - string instead of object.
  expect(validateFields({thumbnail: '/image.jpg'}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "object",
          "message": "Expected object, received string",
          "path": "thumbnail",
          "received": "string",
        },
      ]
    `);

  // Invalid data - missing src.
  expect(validateFields({thumbnail: {alt: 'Alt text'}}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "string",
          "message": "Required",
          "path": "thumbnail.src",
          "received": "undefined",
        },
      ]
    `);

  // Invalid data - invalid alt type.
  expect(validateFields({thumbnail: {src: '/image.jpg', alt: 123}}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "string",
          "message": "Expected string, received number",
          "path": "thumbnail.alt",
          "received": "number",
        },
      ]
    `);
});

test('validates file fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [schema.file({id: 'document'})],
  });

  // Valid data.
  expect(
    validateFields({document: {src: '/doc.pdf'}}, testSchema)
  ).toMatchInlineSnapshot('[]');

  // Invalid data - array instead of object.
  expect(validateFields({document: ['/doc.pdf']}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "object",
          "message": "Expected object, received array",
          "path": "document",
          "received": "array",
        },
      ]
    `);
});

test('validates object fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [
      schema.object({
        id: 'meta',
        fields: [
          schema.string({id: 'title'}),
          schema.string({id: 'description'}),
        ],
      }),
    ],
  });

  // Valid data.
  expect(
    validateFields({meta: {title: 'Hello', description: 'World'}}, testSchema)
  ).toMatchInlineSnapshot('[]');

  // Invalid data - string instead of object.
  expect(validateFields({meta: 'not an object'}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "object",
          "message": "Expected object, received string",
          "path": "meta",
          "received": "string",
        },
      ]
    `);

  // Invalid data - nested field has wrong type.
  expect(validateFields({meta: {title: 123}}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "string",
          "message": "Expected string, received number",
          "path": "meta.title",
          "received": "number",
        },
      ]
    `);

  // Partial validation - only validate provided nested fields.
  expect(
    validateFields({meta: {title: 'Hello'}}, testSchema)
  ).toMatchInlineSnapshot('[]');
});

test('validates array maxItems', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [
      schema.array({
        id: 'items',
        maxItems: 2,
        of: schema.object({fields: [schema.string({id: 'name'})]}),
      }),
    ],
  });

  expect(
    validateFields({items: [{name: 'a'}, {name: 'b'}]}, testSchema)
  ).toMatchInlineSnapshot('[]');

  expect(
    validateFields({items: [{name: 'a'}, {name: 'b'}, {name: 'c'}]}, testSchema)
  ).toMatchInlineSnapshot(`
    [
      {
        "expected": "array with at most 2 items",
        "message": "Expected at most 2 items, received 3",
        "path": "items",
        "received": "array with 3 items",
      },
    ]
  `);
});

test('validates array fields with object items', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [
      schema.array({
        id: 'items',
        of: schema.object({
          fields: [
            schema.string({id: 'name'}),
            schema.number({id: 'quantity'}),
          ],
        }),
      }),
    ],
  });

  // Valid data.
  expect(
    validateFields(
      {
        items: [
          {name: 'Apple', quantity: 5},
          {name: 'Orange', quantity: 3},
        ],
      },
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // Invalid data - string instead of array.
  expect(validateFields({items: 'not an array'}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "array",
          "message": "Expected array, received string",
          "path": "items",
          "received": "string",
        },
      ]
    `);

  // Invalid data - array item has wrong type.
  expect(
    validateFields({items: [{name: 'Apple', quantity: 'five'}]}, testSchema)
  ).toMatchInlineSnapshot(`
    [
      {
        "expected": "number",
        "message": "Expected number, received string",
        "path": "items.0.quantity",
        "received": "string",
      },
    ]
  `);

  // Multiple errors in array.
  expect(
    validateFields(
      {
        items: [
          {name: 123, quantity: 'five'},
          {name: 'Orange', quantity: 3},
        ],
      },
      testSchema
    )
  ).toMatchInlineSnapshot(`
    [
      {
        "expected": "string",
        "message": "Expected string, received number",
        "path": "items.0.name",
        "received": "number",
      },
      {
        "expected": "number",
        "message": "Expected number, received string",
        "path": "items.0.quantity",
        "received": "string",
      },
    ]
  `);
});

test('validates array fields with image items', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [
      schema.array({
        id: 'gallery',
        of: schema.image({}),
      }),
    ],
  });

  // Valid data.
  expect(
    validateFields(
      {gallery: [{src: '/img1.jpg'}, {src: '/img2.jpg', alt: 'Image 2'}]},
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // Invalid data - missing src in array item.
  expect(validateFields({gallery: [{alt: 'Image'}]}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "string",
          "message": "Required",
          "path": "gallery.0.src",
          "received": "undefined",
        },
      ]
    `);
});

test('validates oneOf fields', () => {
  const ImageBlock = schema.define({
    name: 'ImageBlock',
    fields: [schema.image({id: 'image'})],
  });

  const TextBlock = schema.define({
    name: 'TextBlock',
    fields: [schema.string({id: 'text'})],
  });

  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [
      schema.oneOf({
        id: 'content',
        types: [ImageBlock, TextBlock],
      }),
    ],
  });

  // Valid data - ImageBlock.
  expect(
    validateFields(
      {content: {_type: 'ImageBlock', image: {src: '/img.jpg'}}},
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // Valid data - TextBlock.
  expect(
    validateFields({content: {_type: 'TextBlock', text: 'Hello'}}, testSchema)
  ).toMatchInlineSnapshot('[]');

  // Invalid data - missing _type.
  expect(validateFields({content: {text: 'Hello'}}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "valid discriminator value",
          "message": "Invalid discriminator value. Expected 'ImageBlock' | 'TextBlock'",
          "path": "content._type",
          "received": undefined,
        },
      ]
    `);

  // Invalid data - unknown type.
  expect(
    validateFields(
      {content: {_type: 'UnknownBlock', text: 'Hello'}},
      testSchema
    )
  ).toMatchInlineSnapshot(`
    [
      {
        "expected": "valid discriminator value",
        "message": "Invalid discriminator value. Expected 'ImageBlock' | 'TextBlock'",
        "path": "content._type",
        "received": "UnknownBlock",
      },
    ]
  `);

  // Invalid data - wrong field type for the selected type.
  expect(validateFields({content: {_type: 'TextBlock', text: 123}}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "string",
          "message": "Expected string, received number",
          "path": "content.text",
          "received": "number",
        },
      ]
    `);

  // Invalid data - string instead of object.
  expect(validateFields({content: 'ImageBlock'}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "object",
          "message": "Expected object, received string",
          "path": "content",
          "received": "string",
        },
      ]
    `);
});

test('validates richtext fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [schema.richtext({id: 'body'})],
  });

  // Valid data.
  expect(
    validateFields(
      {
        body: {
          version: '2.31.0',
          time: {
            type: 'firestore/timestamp/1.0',
            seconds: 1763675872,
            nanoseconds: 777000000,
          },
          blocks: [{type: 'paragraph', data: {text: 'Hello'}}],
        },
      },
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // Valid data - minimal (only blocks required).
  expect(
    validateFields(
      {
        body: {
          blocks: [{type: 'paragraph', data: {text: 'Hello'}}],
        },
      },
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // Invalid data - string instead of object.
  expect(validateFields({body: 'Hello world'}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "object",
          "message": "Expected object, received string",
          "path": "body",
          "received": "string",
        },
      ]
    `);

  // Invalid data - missing blocks.
  expect(validateFields({body: {version: '2.31.0'}}, testSchema))
    .toMatchInlineSnapshot(`
    [
      {
        "expected": "array",
        "message": "Required",
        "path": "body.blocks",
        "received": "undefined",
      },
    ]
  `);

  // Invalid data - blocks missing required type field.
  expect(
    validateFields({body: {blocks: [{data: {text: 'Hello'}}]}}, testSchema)
  ).toMatchInlineSnapshot(`
    [
      {
        "expected": "string",
        "message": "Required",
        "path": "body.blocks.0.type",
        "received": "undefined",
      },
    ]
  `);

  // Invalid data - blocks formatted as an _array object. Rich text data
  // (Lexical/EditorJS) is stored as-is in Firestore and must use a plain JSON
  // array for `blocks`. The LLM tool prompts call this out, but guard against
  // regressions here so doc_updateField/doc_set cannot persist invalid shapes.
  expect(
    validateFields(
      {
        body: {
          version: 'lexical-0.31.2',
          time: 1763675872000,
          blocks: {
            _array: ['abc'],
            abc: {type: 'paragraph', data: {text: 'Hello'}},
          },
        },
      },
      testSchema
    )
  ).toMatchInlineSnapshot(`
    [
      {
        "expected": "array",
        "message": "Expected array, received object",
        "path": "body.blocks",
        "received": "object",
      },
    ]
  `);
});

test('validates reference fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [schema.reference({id: 'author'})],
  });

  // Valid data.
  expect(
    validateFields(
      {
        author: {
          id: 'Authors/john-doe',
          collection: 'Authors',
          slug: 'john-doe',
        },
      },
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // Invalid data - string instead of object.
  expect(validateFields({author: 'Authors/john-doe'}, testSchema))
    .toMatchInlineSnapshot(`
    [
      {
        "expected": "object",
        "message": "Expected object, received string",
        "path": "author",
        "received": "string",
      },
    ]
  `);

  // Invalid data - missing required fields.
  expect(validateFields({author: {id: 'Authors/john-doe'}}, testSchema))
    .toMatchInlineSnapshot(`
    [
      {
        "expected": "string",
        "message": "Required",
        "path": "author.collection",
        "received": "undefined",
      },
      {
        "expected": "string",
        "message": "Required",
        "path": "author.slug",
        "received": "undefined",
      },
    ]
  `);
});

test('validates references fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [schema.references({id: 'relatedPosts'})],
  });

  // Valid data.
  expect(
    validateFields(
      {
        relatedPosts: [
          {id: 'Posts/post-1', collection: 'Posts', slug: 'post-1'},
          {id: 'Posts/post-2', collection: 'Posts', slug: 'post-2'},
        ],
      },
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // Invalid data - string instead of array.
  expect(validateFields({relatedPosts: 'Posts/post-1'}, testSchema))
    .toMatchInlineSnapshot(`
    [
      {
        "expected": "array",
        "message": "Expected array, received string",
        "path": "relatedPosts",
        "received": "string",
      },
    ]
  `);

  // Invalid data - array with non-object items.
  expect(
    validateFields({relatedPosts: ['Posts/post-1', 'Posts/post-2']}, testSchema)
  ).toMatchInlineSnapshot(`
    [
      {
        "expected": "object",
        "message": "Expected object, received string",
        "path": "relatedPosts.0",
        "received": "string",
      },
      {
        "expected": "object",
        "message": "Expected object, received string",
        "path": "relatedPosts.1",
        "received": "string",
      },
    ]
  `);
});

test('validates complex nested structures', () => {
  const testSchema = schema.define({
    name: 'BlogPost',
    fields: [
      schema.object({
        id: 'meta',
        fields: [schema.string({id: 'title'}), schema.image({id: 'image'})],
      }),
      schema.array({
        id: 'content',
        of: schema.oneOf({
          types: [
            schema.define({
              name: 'TextBlock',
              fields: [schema.string({id: 'text'})],
            }),
            schema.define({
              name: 'ImageBlock',
              fields: [schema.image({id: 'image'})],
            }),
          ],
        }),
      }),
    ],
  });

  // Valid data.
  expect(
    validateFields(
      {
        meta: {title: 'Hello', image: {src: '/img.jpg'}},
        content: [
          {_type: 'TextBlock', text: 'Hello'},
          {_type: 'ImageBlock', image: {src: '/img.jpg'}},
        ],
      },
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // Invalid nested fields.
  expect(
    validateFields(
      {
        meta: {title: 123, image: '/img.jpg'},
        content: [
          {_type: 'TextBlock', text: 123},
          {_type: 'ImageBlock', image: '/img.jpg'},
        ],
      },
      testSchema
    )
  ).toMatchInlineSnapshot(`
    [
      {
        "expected": "string",
        "message": "Expected string, received number",
        "path": "meta.title",
        "received": "number",
      },
      {
        "expected": "object",
        "message": "Expected object, received string",
        "path": "meta.image",
        "received": "string",
      },
      {
        "expected": "string",
        "message": "Expected string, received number",
        "path": "content.0.text",
        "received": "number",
      },
      {
        "expected": "object",
        "message": "Expected object, received string",
        "path": "content.1.image",
        "received": "string",
      },
    ]
  `);
});

test('validates nested oneOf fields', () => {
  const ButtonBlock = schema.define({
    name: 'ButtonBlock',
    fields: [schema.string({id: 'label'}), schema.string({id: 'url'})],
  });

  const VideoBlock = schema.define({
    name: 'VideoBlock',
    fields: [schema.string({id: 'videoId'})],
  });

  const Section = schema.define({
    name: 'Section',
    fields: [
      schema.array({
        id: 'items',
        of: schema.oneOf({
          types: [ButtonBlock, VideoBlock],
        }),
      }),
    ],
  });

  const testSchema = schema.define({
    name: 'Page',
    fields: [
      schema.array({
        id: 'content',
        of: schema.oneOf({types: [Section]}),
      }),
    ],
  });

  // Valid deep structure.
  expect(
    validateFields(
      {
        content: [
          {
            _type: 'Section',
            items: [
              {_type: 'ButtonBlock', label: 'Click me', url: '/'},
              {_type: 'VideoBlock', videoId: '123'},
            ],
          },
        ],
      },
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // Invalid deep structure - wrong discriminator.
  expect(
    validateFields(
      {
        content: [
          {
            _type: 'Section',
            items: [{_type: 'InvalidBlock', label: 'Click me', url: '/'}],
          },
        ],
      },
      testSchema
    )
  ).toMatchInlineSnapshot(`
    [
      {
        "expected": "valid discriminator value",
        "message": "Invalid discriminator value. Expected 'ButtonBlock' | 'VideoBlock'",
        "path": "content.0.items.0._type",
        "received": "InvalidBlock",
      },
    ]
  `);
});

test('fallback validation for unknown types', () => {
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [
      // @ts-expect-error - explicitly testing unknown type
      {id: 'raw', type: 'unknown-type'},
    ],
  });

  // Since we don't know the type, we accept anything.
  expect(validateFields({raw: 'anything'}, testSchema)).toMatchInlineSnapshot(
    '[]'
  );
  expect(warnSpy).toHaveBeenCalledWith('Unknown field type: unknown-type');

  warnSpy.mockRestore();
});

test('partial validation', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [schema.string({id: 'title'}), schema.string({id: 'description'})],
  });

  // Partial data is valid.
  expect(validateFields({title: 'Hello'}, testSchema)).toMatchInlineSnapshot(
    '[]'
  );
  expect(
    validateFields({description: 'World'}, testSchema)
  ).toMatchInlineSnapshot('[]');
});

test('partial validation ignores missing fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [schema.string({id: 'title'}), schema.number({id: 'count'})],
  });

  // Validate errors only for present fields.
  expect(validateFields({title: 'Hello', count: 'not-a-number'}, testSchema))
    .toMatchInlineSnapshot(`
      [
        {
          "expected": "number",
          "message": "Expected number, received string",
          "path": "count",
          "received": "string",
        },
      ]
    `);
});

test('flags fields nested deeper than Firestore allows', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [schema.object({id: 'blocks', fields: []})],
  });

  /** Builds a value nested `levels` maps deep. */
  function nest(levels: number): any {
    let value: any = 'leaf';
    for (let i = 0; i < levels; i++) {
      value = {a: value};
    }
    return value;
  }

  // `fields.blocks` is depth 1, so 19 more maps lands the leaf at depth 20 —
  // the deepest write Firestore accepts.
  expect(validateFields({blocks: nest(19)}, testSchema)).toMatchInlineSnapshot(
    '[]'
  );

  // One more level puts the leaf past the limit.
  expect(validateFields({blocks: nest(20)}, testSchema)).toMatchInlineSnapshot(`
    [
      {
        "expected": "at most 20 levels of nesting",
        "message": ""blocks.a.a.a.a.a.a.a.a.a.a.a.a.a.a.a.a.a.a.a.a" is nested 21 levels deep. Firestore cannot save fields nested more than 20 levels deep. Flatten the content, or split it into a separate doc and use a reference field.",
        "path": "blocks.a.a.a.a.a.a.a.a.a.a.a.a.a.a.a.a.a.a.a.a",
        "received": "21 levels",
      },
    ]
  `);
});

test('validates password fields', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [schema.password({id: 'password'})],
  });

  // Valid hashed value.
  expect(
    validateFields(
      {
        password: {
          algorithm: 'pbkdf2-sha256',
          iterations: 600000,
          salt: 'c2FsdA==',
          hash: 'aGFzaA==',
        },
      },
      testSchema
    )
  ).toMatchInlineSnapshot('[]');

  // Plain text passwords are never valid.
  expect(validateFields({password: 'hunter2'}, testSchema))
    .toMatchInlineSnapshot(`
    [
      {
        "expected": "object",
        "message": "Expected object, received string",
        "path": "password",
        "received": "string",
      },
    ]
  `);

  // Missing and mistyped keys.
  expect(
    validateFields(
      {password: {algorithm: 'pbkdf2-sha256', iterations: '1', salt: 'x'}},
      testSchema
    )
  ).toMatchInlineSnapshot(`
    [
      {
        "expected": "number",
        "message": "Expected number, received string",
        "path": "password.iterations",
        "received": "string",
      },
      {
        "expected": "string",
        "message": "Required",
        "path": "password.hash",
        "received": "undefined",
      },
    ]
  `);
});

test('validates localized values', () => {
  const testSchema = schema.define({
    name: 'TestSchema',
    fields: [
      schema.string({id: 'title'}),
      schema.object({
        id: 'hero',
        fields: [schema.image({id: 'image'})],
      }),
    ],
  });

  expect(
    validateFields(
      {
        title: 'Hello',
        '@title': {
          translate: false,
          localizedValues: {de: 'Hallo', fr: null, '@de': {foo: 1}},
        },
        hero: {
          '@image': {localizedValues: {de: {src: 'de.png'}, fr: 'fr.png'}},
        },
        '@hero': {localizedValues: []},
      },
      testSchema
    )
  ).toMatchInlineSnapshot(`
    [
      {
        "expected": "object",
        "message": "Expected object, received string",
        "path": "hero.@image.localizedValues.fr",
        "received": "string",
      },
      {
        "expected": "object",
        "message": "Expected object, received array",
        "path": "@hero.localizedValues",
        "received": "array",
      },
    ]
  `);
});

test('validates oneOf values against the collection types map', () => {
  // `getCollectionSchema()` stores oneOf types as names, hoisted to `types`.
  const collection = {
    name: 'Pages',
    fields: [
      schema.array({id: 'modules', of: schema.oneOf({types: ['Hero']})}),
    ],
    types: {
      Hero: {
        name: 'Hero',
        fields: [schema.string({id: 'title'}), schema.number({id: 'count'})],
      },
    },
  } as unknown as schema.Schema;

  expect(
    validateFields(
      {modules: [{_type: 'Hero', title: 'Hi', count: 1}]},
      collection
    )
  ).toEqual([]);
  expect(
    validateFields({modules: [{_type: 'Hero', title: 123}]}, collection)
  ).toMatchObject([
    {path: 'modules.0.title', message: 'Expected string, received number'},
  ]);
  expect(
    validateFields({modules: [{_type: 'Nope'}]}, collection)
  ).toMatchObject([{path: 'modules.0._type'}]);
});

test('handles null without throwing', () => {
  const testSchema = schema.define({
    name: 'Test',
    fields: [
      schema.date({id: 'date'}),
      schema.datetime({id: 'datetime'}),
      schema.image({id: 'image'}),
      schema.reference({id: 'reference'}),
      schema.object({id: 'object', fields: []}),
      schema.richtext({id: 'body'}),
      schema.oneOf({id: 'oneof', types: []}),
      schema.array({id: 'items', of: schema.object({fields: []})}),
    ],
  });

  // The CMS UI clears these fields by storing null.
  for (const id of ['date', 'datetime', 'image', 'reference']) {
    expect(validateFields({[id]: null}, testSchema)).toEqual([]);
  }
  for (const id of ['object', 'body', 'oneof']) {
    expect(validateFields({[id]: null}, testSchema)).toMatchObject([
      {path: id, message: 'Expected object, received null'},
    ]);
  }
  expect(validateFields({items: [null]}, testSchema)).toMatchObject([
    {path: 'items.0'},
  ]);
});

test('rejects rich text blocks that break the renderer or editor', () => {
  const testSchema = schema.define({
    name: 'Test',
    fields: [schema.richtext({id: 'body'})],
  });
  const validate = (block: any) =>
    validateFields(
      {body: {version: '1', time: 1, blocks: [block]}},
      testSchema
    ).map((error) => error.path);

  expect(validate({type: 'paragraph', data: {text: 'Hello'}})).toEqual([]);
  expect(validate({type: 'heading', data: {level: 2, text: 'Hi'}})).toEqual([]);
  expect(
    validate({
      type: 'orderedList',
      data: {items: [{content: 'a', items: [{content: 'b'}]}]},
    })
  ).toEqual([]);
  expect(
    validate({
      type: 'table',
      data: {
        rows: [
          {
            cells: [
              {
                type: 'data',
                blocks: [{type: 'paragraph', data: {text: 'cell'}}],
              },
            ],
          },
        ],
      },
    })
  ).toEqual([]);

  const prefix = 'body.blocks.0.data';
  expect(validate({type: 'heading', data: {level: 9, text: 'Hi'}})).toEqual([
    `${prefix}.level`,
  ]);
  expect(validate({type: 'paragraph', data: {text: {a: 1}}})).toEqual([
    `${prefix}.text`,
  ]);
  expect(validate({type: 'unorderedList', data: {items: 'abc'}})).toEqual([
    `${prefix}.items`,
  ]);
  expect(validate({type: 'unorderedList', data: {items: ['a']}})).toEqual([
    `${prefix}.items.0`,
  ]);
  expect(validate({type: 'table', data: {rows: [{}]}})).toEqual([
    `${prefix}.rows.0.cells`,
  ]);
  expect(
    validate({
      type: 'table',
      data: {
        rows: [{cells: [{blocks: [{type: 'paragraph', data: {text: 1}}]}]}],
      },
    })
  ).toEqual([`${prefix}.rows.0.cells.0.blocks.0.data.text`]);
  expect(
    validate({type: 'paragraph', data: {text: 'x', components: {a: null}}})
  ).toEqual([`${prefix}.components.a`]);
  // Arrays can't be stored inside of arrays.
  expect(validate({type: 'custom', data: {content: [['a']]}})).toEqual([
    `${prefix}.content.0`,
  ]);
});

test('rejects values that can not be stored', () => {
  const testSchema = schema.define({
    name: 'Test',
    fields: [
      schema.number({id: 'count'}),
      schema.object({id: 'hero', fields: [schema.string({id: 'title'})]}),
    ],
  });
  expect(validateFields({count: Infinity}, testSchema)).toHaveLength(1);
  // An `_array` map on an object field would read back as an array.
  expect(
    validateFields({hero: {_array: ['a'], a: {title: 'x'}}}, testSchema)
  ).toMatchObject([{path: 'hero'}]);
  expect(
    validateFields(JSON.parse('{"hero": {"__proto__": {"a": 1}}}'), testSchema)
  ).toMatchObject([{path: 'hero.__proto__'}]);
});

test('strict mode reports likely mistakes', () => {
  const testSchema = schema.define({
    name: 'Test',
    fields: [
      schema.string({id: 'title'}),
      schema.select({id: 'theme', options: ['light', 'dark']}),
      schema.select({id: 'tag', options: ['a'], creatable: true}),
      schema.multiselect({id: 'tags', options: [{value: 'a'}]}),
      schema.richtext({
        id: 'body',
        blockComponents: [{name: 'Callout', fields: []}],
      }),
      schema.reference({id: 'ref'}),
    ],
  });
  const data = {
    titel: 'Typo',
    _system: 'ignored',
    '@title': {},
    theme: 'blue',
    tag: 'anything',
    tags: ['b'],
    body: {
      blocks: [
        {type: 'header', data: {}},
        {type: 'Callout', data: {}},
      ],
    },
    ref: {id: 'Pages/a', collection: 'Pages', slug: 'b'},
  };
  // None of these break anything, so they're valid by default.
  expect(validateFields(data, testSchema)).toEqual([]);
  expect(
    validateFields(data, testSchema, {strict: true}).map((error) => error.path)
  ).toEqual(['theme', 'tags.0', 'body.blocks.0.type', 'ref.id', 'titel']);
});

test('validates _array object keys are autogenerated and match _array exactly', () => {
  const testSchema = schema.define({
    name: 'Test',
    fields: [
      schema.array({
        id: 'items',
        of: schema.object({fields: [schema.string({id: 'name'})]}),
      }),
    ],
  });

  // Valid `_array` object with autogenerated 6-char alphanumeric keys.
  expect(
    validateFields(
      {
        items: {
          _array: ['aB3xK9', 'mN7pQ2'],
          aB3xK9: {name: 'One'},
          mN7pQ2: {name: 'Two'},
        },
      },
      testSchema
    )
  ).toEqual([]);

  // Non-autogenerated keys (numeric, human-readable, short).
  const badKeys = validateFields(
    {
      items: {
        _array: ['0', 'hero-section', 'ab'],
        0: {name: 'One'},
        'hero-section': {name: 'Two'},
        ab: {name: 'Three'},
      },
    },
    testSchema
  );
  expect(badKeys.map((e) => e.path)).toEqual([
    'items._array.0',
    'items._array.1',
    'items._array.2',
  ]);

  // Key listed in `_array` but missing from the object.
  const missingKey = validateFields(
    {
      items: {
        _array: ['aB3xK9', 'mN7pQ2'],
        aB3xK9: {name: 'One'},
      },
    },
    testSchema
  );
  expect(missingKey).toMatchObject([
    {
      path: 'items.mN7pQ2',
      message: expect.stringContaining('missing from the object'),
    },
  ]);

  // Extra key on the object not listed in `_array`.
  const extraKey = validateFields(
    {
      items: {
        _array: ['aB3xK9'],
        aB3xK9: {name: 'One'},
        xY9zW1: {name: 'Orphan'},
      },
    },
    testSchema
  );
  expect(extraKey).toMatchObject([
    {
      path: 'items.xY9zW1',
      message: expect.stringContaining('not listed in _array'),
    },
  ]);

  // Duplicate key in `_array`.
  const duplicateKey = validateArrayObject(
    {
      _array: ['aB3xK9', 'aB3xK9'],
      aB3xK9: {name: 'One'},
    },
    'items'
  );
  expect(duplicateKey).toMatchObject([
    {
      path: 'items._array.1',
      message: expect.stringContaining('Duplicate array key'),
    },
  ]);

  // Invalid or duplicate `_arrayKey` on plain array items.
  const badArrayKey = validateFields(
    {
      items: [
        {name: 'One', _arrayKey: 'item-1'},
        {name: 'Two', _arrayKey: 'aB3xK9'},
        {name: 'Three', _arrayKey: 'aB3xK9'},
      ],
    },
    testSchema
  );
  expect(badArrayKey.map((e) => e.path)).toEqual([
    'items.0._arrayKey',
    'items.2._arrayKey',
  ]);

  // Deep validation finds malformed `_array` objects anywhere in raw fields.
  const deepErrors = validateArrayObjectsDeep({
    section: {
      cards: {
        _array: ['card_1'],
        card_1: {title: 'Hi'},
        extra1: {title: 'Oops'},
      },
    },
  });
  expect(deepErrors.map((e) => e.path)).toEqual([
    'section.cards._array.0',
    'section.cards.extra1',
  ]);
});
