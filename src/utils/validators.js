export class ControlValidator {
  static validate(control) {
    return Boolean(control?.control_id && control?.control_title && control?.control_description);
  }
}

export class RequirementValidator {
  static validate(requirement) {
    return Boolean(
      requirement?.requirement_id
      && requirement?.requirement_title
      && requirement?.requirement_description
      && requirement?.framework_name,
    );
  }
}
