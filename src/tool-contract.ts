import { buildToolDescription, getToolDefinition, type ToolName } from "./tool-catalog.js";
import { toolOutputShape } from "./tool-output-schemas.js";

/** Build the model-facing contract for one tool from the canonical catalog. */
export function toolContract<const Name extends ToolName>(name: Name) {
  const definition = getToolDefinition(name);
  return {
    title: definition.title,
    description: buildToolDescription(name),
    outputSchema: toolOutputShape(name),
    _meta: {
      "picassoweb/tool": {
        category: definition.category,
        cost: definition.cost,
        writesFiles: definition.writesFiles,
        sessionPolicy: definition.sessionPolicy,
        supersedes: [...definition.supersedes],
        nextTools: [...definition.nextTools],
        profiles: [...definition.profiles],
      },
    },
  };
}
