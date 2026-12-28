import {
  ComponentChildren,
  ComponentProps,
  FunctionalComponent,
  createContext,
} from 'preact';
import {useContext} from 'preact/hooks';

export interface HtmlContext {
  htmlAttrs: ComponentProps<'html'>;
  headAttrs: ComponentProps<'head'>;
  headComponents: ComponentChildren[];
  bodyAttrs: ComponentProps<'body'>;
  scriptDeps: Array<ComponentProps<'script'>>;
  /**
   * Source paths of components rendered on the page whose CSS deps should be
   * injected, even when the component is imported dynamically (and therefore
   * not reachable via the route's static import graph). Registered via
   * `<StyleDeps>`.
   */
  styleDeps: string[];
}

export const HTML_CONTEXT = createContext<HtmlContext | null>(null);

export type HtmlProps = ComponentProps<'html'> & {
  children?: ComponentChildren;
};

/**
 * The `<Html>` component can be used to update attrs in the `<html>` tag.
 *
 * Usage:
 *
 * ```tsx
 * <Html lang="en-US">
 *   <h1>Hello world</h1>
 * </Html>
 * ```
 */
export const Html: FunctionalComponent<HtmlProps> = ({children, ...attrs}) => {
  const context = useContext(HTML_CONTEXT);
  if (!context) {
    throw new Error(
      'HTML_CONTEXT not found, double-check usage of the <Html> component'
    );
  }
  context.htmlAttrs = attrs;
  return <>{children}</>;
};
