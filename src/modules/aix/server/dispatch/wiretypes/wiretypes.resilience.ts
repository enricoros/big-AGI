import type * as z from 'zod/v4';


/**
 * The error of a forward-compatibility union, `z.union([known, looseUnknown], { error: wireKnownShapeError })`: the unions
 * of the wire types that let a type this build does not list through (an Anthropic block or delta, an OpenAI output item).
 *
 * Such a union fails only on a known type with an unexpected shape, and what failed is in the first option's issues,
 * nested where z.prettifyError does not print them: a parse failure then read "Invalid input", with no field.
 * The loose option's refine needs `abort: true`: without it the union reports that refusal alone, as an invalid `type`.
 */
export const wireKnownShapeError: z.core.$ZodErrorMap<z.core.$ZodIssueInvalidUnion> = (issue) => {
  const known = issue.errors?.[0];
  return !known?.length ? undefined
    : _issuesOfTheMatchedType(known).map(({ message, path }) => path.length ? `${message} at ${path.join('.')}` : message).join('; ');
};

/** Where `known` is itself a plain union, every option reports: one that fails on `type` is another type's shape, and is left out */
function _issuesOfTheMatchedType(issues: readonly z.core.$ZodIssue[]): z.core.$ZodIssue[] {
  return issues.flatMap(issue => {
    if (issue.code !== 'invalid_union' || !issue.errors?.length) return [issue];
    const matched = issue.errors.filter(option => !option.some(({ path }) => path.length === 1 && path[0] === 'type'));
    return (matched.length ? matched : issue.errors).flatMap(_issuesOfTheMatchedType)
      .map(inner => ({ ...inner, path: [...issue.path, ...inner.path] }));
  });
}
