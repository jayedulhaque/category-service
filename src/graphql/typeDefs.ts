export const typeDefs = `#graphql
  type Category {
    id: ID!
    name: String!
    parentId: ID
    path: String!
    isActive: Boolean!
    parent: Category
  }

  type Query {
    getCategories: [Category!]!
    getCategory(id: ID!): Category
    searchCategoryByName(name: String!): Category
  }

  input CreateCategoryInput {
    name: String!
    parentId: ID
  }

  input UpdateCategoryInput {
    id: ID!
    name: String
    parentId: ID
  }

  type Mutation {
    createCategory(input: CreateCategoryInput!): Category!
    updateCategory(input: UpdateCategoryInput!): Category!
    deactivateCategory(id: ID!): Category!
    deleteCategory(id: ID!): Boolean!
  }
`;
