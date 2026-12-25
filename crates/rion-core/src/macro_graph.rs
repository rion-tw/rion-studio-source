use std::collections::{HashMap, HashSet};

use serde_json::Value;

use crate::{
    error::{CoreError, CoreResult},
    model::MacroStepDefinition,
};

/// Validates the graph of already typed Macros, given as id and steps.
pub(crate) fn validate_macro_steps_graph<'a>(
    macros: impl IntoIterator<Item = (&'a str, &'a [MacroStepDefinition])>,
) -> CoreResult<()> {
    let mut dependencies = HashMap::new();
    for (id, steps) in macros {
        let targets = steps
            .iter()
            .filter_map(|step| match step {
                MacroStepDefinition::Macro { macro_id, .. } => Some(macro_id.as_str()),
                _ => None,
            })
            .collect();
        insert_dependencies(&mut dependencies, id, targets)?;
    }
    validate_dependencies(&dependencies)
}

pub fn validate_macro_graph(macros: &[Value]) -> CoreResult<()> {
    let mut dependencies = HashMap::<&str, Vec<&str>>::new();
    for macro_value in macros {
        let object = macro_value
            .as_object()
            .ok_or_else(|| CoreError::InvalidInput("macro must be an object".to_owned()))?;
        let id = object
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| !id.trim().is_empty())
            .ok_or_else(|| CoreError::InvalidInput("macro requires id".to_owned()))?;
        let steps = object
            .get("steps")
            .and_then(Value::as_array)
            .ok_or_else(|| CoreError::InvalidInput(format!("macro {id} has invalid steps")))?;
        let targets = steps
            .iter()
            .filter(|step| step.get("type").and_then(Value::as_str) == Some("macro"))
            .map(|step| {
                step.get("macroId")
                    .and_then(Value::as_str)
                    .filter(|target| !target.trim().is_empty())
                    .ok_or_else(|| {
                        CoreError::InvalidInput(format!(
                            "macro {id} contains an invalid macro dependency"
                        ))
                    })
            })
            .collect::<CoreResult<Vec<_>>>()?;
        insert_dependencies(&mut dependencies, id, targets)?;
    }
    validate_dependencies(&dependencies)
}

fn insert_dependencies<'a>(
    dependencies: &mut HashMap<&'a str, Vec<&'a str>>,
    id: &'a str,
    targets: Vec<&'a str>,
) -> CoreResult<()> {
    if dependencies.insert(id, targets).is_some() {
        return Err(CoreError::InvalidInput(format!("duplicate macro id: {id}")));
    }
    Ok(())
}

fn validate_dependencies(dependencies: &HashMap<&str, Vec<&str>>) -> CoreResult<()> {
    for (&id, targets) in dependencies {
        for target in targets {
            if !dependencies.contains_key(target) {
                return Err(CoreError::InvalidInput(format!(
                    "macro {id} references missing macro {target}"
                )));
            }
        }
    }

    let mut visiting = HashSet::new();
    let mut visited = HashSet::new();
    for id in dependencies.keys().copied() {
        visit(id, dependencies, &mut visiting, &mut visited)?;
    }
    Ok(())
}

/// Depth-first cycle check with an explicit stack: a stored or imported
/// snapshot can chain arbitrarily many Macros, which must not exhaust the
/// calling thread's stack.
fn visit<'a>(
    root: &'a str,
    dependencies: &HashMap<&'a str, Vec<&'a str>>,
    visiting: &mut HashSet<&'a str>,
    visited: &mut HashSet<&'a str>,
) -> CoreResult<()> {
    if visited.contains(root) {
        return Ok(());
    }
    visiting.insert(root);
    let mut stack = vec![(root, 0_usize)];
    while let Some(&(id, next)) = stack.last() {
        let target = dependencies
            .get(id)
            .and_then(|targets| targets.get(next))
            .copied();
        let Some(target) = target else {
            stack.pop();
            visiting.remove(id);
            visited.insert(id);
            continue;
        };
        if let Some(frame) = stack.last_mut() {
            frame.1 = next + 1;
        }
        if visited.contains(target) {
            continue;
        }
        if !visiting.insert(target) {
            return Err(CoreError::InvalidInput(format!(
                "macro dependency cycle detected at {target}"
            )));
        }
        stack.push((target, 0));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn accepts_acyclic_dependencies() {
        validate_macro_graph(&[
            json!({"id":"a","steps":[{"type":"macro","macroId":"b"}]}),
            json!({"id":"b","steps":[]}),
        ])
        .unwrap();
    }

    #[test]
    fn rejects_missing_dependencies_and_cycles() {
        assert!(
            validate_macro_graph(&[json!({
                "id":"a","steps":[{"type":"macro","macroId":"missing"}]
            })])
            .unwrap_err()
            .to_string()
            .contains("missing")
        );
        assert!(
            validate_macro_graph(&[
                json!({"id":"a","steps":[{"type":"macro","macroId":"b"}]}),
                json!({"id":"b","steps":[{"type":"macro","macroId":"a"}]})
            ])
            .unwrap_err()
            .to_string()
            .contains("cycle")
        );
    }

    #[test]
    fn deep_dependency_chains_do_not_exhaust_the_stack() {
        const DEPTH: usize = 50_000;
        let chain = (0..DEPTH)
            .map(|index| {
                let steps = if index + 1 < DEPTH {
                    json!([{"type":"macro","macroId":format!("m{}", index + 1)}])
                } else {
                    json!([])
                };
                json!({"id": format!("m{index}"), "steps": steps})
            })
            .collect::<Vec<_>>();
        let mut cyclic = chain.clone();
        cyclic[DEPTH - 1]["steps"] = json!([{"type":"macro","macroId":"m0"}]);
        let (acyclic, cyclic) = std::thread::Builder::new()
            .stack_size(256 * 1024)
            .spawn(move || (validate_macro_graph(&chain), validate_macro_graph(&cyclic)))
            .unwrap()
            .join()
            .unwrap();
        acyclic.unwrap();
        assert!(cyclic.unwrap_err().to_string().contains("cycle"));
    }

    #[test]
    fn self_and_diamond_dependencies_are_classified() {
        assert!(
            validate_macro_graph(&[json!({"id":"a","steps":[{"type":"macro","macroId":"a"}]})])
                .unwrap_err()
                .to_string()
                .contains("cycle detected at a")
        );
        validate_macro_graph(&[
            json!({"id":"a","steps":[{"type":"macro","macroId":"b"},{"type":"macro","macroId":"c"}]}),
            json!({"id":"b","steps":[{"type":"macro","macroId":"d"}]}),
            json!({"id":"c","steps":[{"type":"macro","macroId":"d"}]}),
            json!({"id":"d","steps":[]}),
        ])
        .unwrap();
    }
}
