import { GraphQLError } from 'graphql';
import mongoose, { Types } from 'mongoose';
import {
  bustAllCategoryCaches,
  getCache,
  setCache,
} from '../config/redis';
import { Category, ICategory } from '../models/Category';
import { buildDescendantRegex, buildPath } from '../utils/path';

type CategoryDoc = ICategory & { _id: Types.ObjectId };

interface CategoryParent {
  id: string;
  name: string;
  parentId: string | null;
  path: string;
  isActive: boolean;
}

function toGraphQLCategory(doc: CategoryDoc | Record<string, unknown>): CategoryParent {
  const d = doc as CategoryDoc;
  return {
    id: String(d._id),
    name: d.name,
    parentId: d.parentId ? String(d.parentId) : null,
    path: d.path,
    isActive: d.isActive,
  };
}

function badUserInput(message: string): never {
  throw new GraphQLError(message, {
    extensions: { code: 'BAD_USER_INPUT' },
  });
}

function notFound(message: string): never {
  throw new GraphQLError(message, {
    extensions: { code: 'NOT_FOUND' },
  });
}

function conflict(message: string): never {
  throw new GraphQLError(message, {
    extensions: { code: 'CONFLICT' },
  });
}

function invalidOperation(message: string): never {
  throw new GraphQLError(message, {
    extensions: { code: 'INVALID_OPERATION' },
  });
}

function assertValidObjectId(id: string, label = 'ID'): void {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    badUserInput(`Invalid ${label}: ${id}`);
  }
}

async function rewriteDescendantPaths(
  oldPath: string,
  newPath: string
): Promise<void> {
  const descendants = await Category.find({
    path: { $regex: buildDescendantRegex(oldPath) },
  }).lean();

  const bulkOps = descendants.map((cat) => ({
    updateOne: {
      filter: { _id: cat._id },
      update: {
        $set: {
          path: cat.path.replace(oldPath, newPath),
        },
      },
    },
  }));

  if (bulkOps.length > 0) {
    await Category.bulkWrite(bulkOps);
  }
}

export const resolvers = {
  Category: {
    id: (parent: CategoryParent) => parent.id,
    parent: async (parent: CategoryParent) => {
      if (!parent.parentId) return null;
      const doc = await Category.findById(parent.parentId).lean();
      if (!doc) return null;
      return toGraphQLCategory(doc);
    },
  },

  Query: {
    getCategories: async (): Promise<CategoryParent[]> => {
      const cacheKey = 'categories:all';
      const cached = await getCache<CategoryParent[]>(cacheKey);
      if (cached) return cached;

      const categories = await Category.find().sort({ path: 1 }).lean();
      const result = categories.map((c) => toGraphQLCategory(c));
      await setCache(cacheKey, result);
      return result;
    },

    getCategory: async (
      _: unknown,
      { id }: { id: string }
    ): Promise<CategoryParent | null> => {
      assertValidObjectId(id);
      const cacheKey = `category:${id}`;
      const cached = await getCache<CategoryParent>(cacheKey);
      if (cached) return cached;

      const doc = await Category.findById(id).lean();
      if (!doc) return null;

      const result = toGraphQLCategory(doc);
      await setCache(cacheKey, result);
      return result;
    },

    searchCategoryByName: async (
      _: unknown,
      { name }: { name: string }
    ): Promise<CategoryParent | null> => {
      const trimmed = name.trim();
      if (!trimmed) badUserInput('Category name cannot be empty');

      const cacheKey = `search:${trimmed}`;
      const cached = await getCache<CategoryParent>(cacheKey);
      if (cached) return cached;

      const doc = await Category.findOne({ name: trimmed }).lean();
      if (!doc) return null;

      const result = toGraphQLCategory(doc);
      await setCache(cacheKey, result);
      return result;
    },
  },

  Mutation: {
    createCategory: async (
      _: unknown,
      { input }: { input: { name: string; parentId?: string | null } }
    ): Promise<CategoryParent> => {
      const name = input.name?.trim();
      if (!name) badUserInput('Category name is required');

      let parentId: Types.ObjectId | null = null;
      let path: string;

      if (input.parentId) {
        assertValidObjectId(input.parentId, 'parentId');
        const parent = await Category.findById(input.parentId);
        if (!parent) notFound(`Parent category not found: ${input.parentId}`);
        if (!parent.isActive) {
          invalidOperation('Cannot create a category under an inactive parent');
        }
        parentId = parent._id as Types.ObjectId;
        path = buildPath(parent.path, name);
      } else {
        path = buildPath(null, name);
      }

      try {
        const created = await Category.create({
          name,
          parentId,
          path,
          isActive: true,
        });
        await bustAllCategoryCaches();
        return toGraphQLCategory(created);
      } catch (err: unknown) {
        if (
          err &&
          typeof err === 'object' &&
          'code' in err &&
          (err as { code: number }).code === 11000
        ) {
          conflict(`Category name "${name}" already exists`);
        }
        throw err;
      }
    },

    updateCategory: async (
      _: unknown,
      {
        input,
      }: {
        input: {
          id: string;
          name?: string;
          parentId?: string | null;
        };
      }
    ): Promise<CategoryParent> => {
      assertValidObjectId(input.id);
      const category = await Category.findById(input.id);
      if (!category) notFound(`Category not found: ${input.id}`);

      const oldPath = category.path;
      let newName = category.name;
      let newParentId = category.parentId;

      if (input.name !== undefined) {
        const trimmed = input.name.trim();
        if (!trimmed) badUserInput('Category name cannot be empty');
        newName = trimmed;
      }

      const reparenting =
        input.parentId !== undefined &&
        String(input.parentId ?? '') !== String(category.parentId ?? '');

      if (reparenting) {
        if (input.parentId) {
          assertValidObjectId(input.parentId, 'parentId');
          if (input.parentId === input.id) {
            invalidOperation('A category cannot be its own parent');
          }

          const newParent = await Category.findById(input.parentId);
          if (!newParent) {
            notFound(`Parent category not found: ${input.parentId}`);
          }
          if (!newParent.isActive) {
            invalidOperation('Cannot move a category under an inactive parent');
          }
          if (newParent.path.startsWith(category.path)) {
            invalidOperation(
              'Cannot move a category under one of its descendants'
            );
          }
          newParentId = newParent._id as Types.ObjectId;
        } else {
          newParentId = null;
        }
      }

      if (newName !== category.name) {
        const existing = await Category.findOne({
          name: newName,
          _id: { $ne: category._id },
        });
        if (existing) {
          conflict(`Category name "${newName}" already exists`);
        }
      }

      let newPath: string;
      if (reparenting) {
        if (newParentId) {
          const parent = await Category.findById(newParentId);
          if (!parent) notFound('Parent category not found');
          newPath = buildPath(parent.path, newName);
        } else {
          newPath = buildPath(null, newName);
        }
      } else if (newName !== category.name) {
        const segments = oldPath.split(',').filter(Boolean);
        segments[segments.length - 1] = newName;
        newPath = `,${segments.join(',')},`;
      } else {
        newPath = oldPath;
      }

      if (newPath !== oldPath) {
        category.name = newName;
        category.parentId = newParentId;
        category.path = newPath;
        await category.save();
        await rewriteDescendantPaths(oldPath, newPath);
      } else if (newName !== category.name) {
        category.name = newName;
        await category.save();
      }

      await bustAllCategoryCaches();
      const updated = await Category.findById(input.id);
      if (!updated) notFound(`Category not found: ${input.id}`);
      return toGraphQLCategory(updated);
    },

    deactivateCategory: async (
      _: unknown,
      { id }: { id: string }
    ): Promise<CategoryParent> => {
      assertValidObjectId(id);
      const category = await Category.findById(id);
      if (!category) notFound(`Category not found: ${id}`);

      await Category.updateMany(
        { path: { $regex: buildDescendantRegex(category.path) } },
        { $set: { isActive: false } }
      );

      await bustAllCategoryCaches();

      const deactivated = await Category.findById(id).lean();
      if (!deactivated) notFound(`Category not found: ${id}`);
      return toGraphQLCategory(deactivated);
    },

    deleteCategory: async (
      _: unknown,
      { id }: { id: string }
    ): Promise<boolean> => {
      assertValidObjectId(id);
      const category = await Category.findById(id);
      if (!category) notFound(`Category not found: ${id}`);

      await Category.deleteMany({
        path: { $regex: buildDescendantRegex(category.path) },
      });

      await bustAllCategoryCaches();
      return true;
    },
  },
};
