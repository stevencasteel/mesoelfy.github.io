import { ComponentType } from './ComponentType';

export abstract class Component {
  abstract readonly _type: ComponentType;

  /** Pooled components start over from this data. */
  public reset?(data: object): this;
}
