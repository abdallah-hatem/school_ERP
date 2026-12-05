import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { CONTROLLER_WATERMARK, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import ts from 'typescript';

/*
 * Test support for the controller scans in CI (audit D6, permissions R4): find every controller
 * under src/ and list its route handlers, so a rule ("every write is audited", "every handler
 * declares its permission") is checked against all of them — including ones added later.
 * Used only by specs.
 */

export type ControllerClass = { new (...args: never[]): unknown; name: string; prototype: object };

export interface RouteHandler {
  method: RequestMethod;
  /** `/hr/penalties/:id/approve` — the path alone. */
  path: string;
  /** The handler's method name on its controller. */
  name: string;
  /** `POST /hr/penalties/:id/approve (PenaltiesController.approve)` — for failure messages. */
  route: string;
  controller: ControllerClass;
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- any route handler
  handler: Function;
}

/** Every `*.controller.ts` file under `dir`. */
export function controllerFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return controllerFiles(path);
    return entry.name.endsWith('.controller.ts') ? [path] : [];
  });
}

/** Every class decorated with `@Controller()` exported by a `*.controller.ts` under `srcDir`. */
export function appControllers(srcDir: string): ControllerClass[] {
  return [...controllerSources(srcDir).keys()];
}

/** Every controller class under `srcDir` → the file that declares it. */
export function controllerSources(srcDir: string): Map<ControllerClass, string> {
  const out = new Map<ControllerClass, string>();
  for (const file of controllerFiles(srcDir)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- load each controller file
    const exported = require(file) as Record<string, unknown>;
    for (const value of Object.values(exported)) {
      if (typeof value === 'function' && Reflect.getMetadata(CONTROLLER_WATERMARK, value) === true) {
        out.set(value as ControllerClass, file);
      }
    }
  }
  return out;
}

/**
 * A handler's source as written: its declared return type and its body (empty when the class or
 * method isn't found in `file`). For scans that judge a handler by what it does (an export answers a
 * file).
 */
export function handlerSource(file: string, className: string, methodName: string): { returnType: string; body: string } {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  for (const node of source.statements) {
    if (!ts.isClassDeclaration(node) || node.name?.text !== className) continue;
    for (const member of node.members) {
      if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name) && member.name.text === methodName) {
        return { returnType: member.type?.getText(source) ?? '', body: member.body?.getText(source) ?? '' };
      }
    }
  }
  return { returnType: '', body: '' };
}

/** What the type checker knows about one handler. */
export interface HandlerTypes {
  /** What it really returns (Promise unwrapped): the declared type, else the inferred one. */
  returns: string;
  /** The entity ids it takes in its body or query: `body.employeeId`, `query.contractIds`. */
  idInputs: string[];
}

const ID_NAME = /^\w*Ids?$/;

/**
 * Each handler of `files`, by `Class.method`, as the type checker sees it — what it returns (a
 * service call's `StreamableFile` included, declared or not) and the ids its `@Body` / `@Query`
 * carry (a DTO's `…Id` / `…Ids` properties, or a named `@Query('employeeId')`). One program over the
 * files and what they import.
 */
export function handlerTypes(files: string[], tsconfig: string): Map<string, HandlerTypes> {
  const config = ts.readConfigFile(tsconfig, (path) => ts.sys.readFile(path));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, join(tsconfig, '..'));
  const program = ts.createProgram(files, { ...parsed.options, noEmit: true, incremental: false });
  const checker = program.getTypeChecker();
  const out = new Map<string, HandlerTypes>();
  for (const file of files) {
    const source = program.getSourceFile(file);
    if (!source) continue;
    for (const node of source.statements) {
      if (!ts.isClassDeclaration(node) || !node.name) continue;
      for (const member of node.members) {
        if (!ts.isMethodDeclaration(member) || !ts.isIdentifier(member.name)) continue;
        const signature = checker.getSignatureFromDeclaration(member);
        if (!signature) continue;
        const returned = checker.getReturnTypeOfSignature(signature);
        const awaited = checker.getAwaitedType(returned) ?? returned;
        const idInputs: string[] = [];
        for (const param of member.parameters) {
          for (const decorator of ts.getDecorators(param) ?? []) {
            const call = decorator.expression;
            if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) continue;
            const where = call.expression.text === 'Body' ? 'body' : call.expression.text === 'Query' ? 'query' : null;
            if (!where) continue;
            const named = call.arguments[0];
            if (named && ts.isStringLiteral(named)) {
              if (ID_NAME.test(named.text)) idInputs.push(`${where}.${named.text}`);
              continue;
            }
            for (const prop of checker.getTypeAtLocation(param).getProperties()) {
              if (ID_NAME.test(prop.name)) idInputs.push(`${where}.${prop.name}`);
            }
          }
        }
        out.set(`${node.name.text}.${member.name.text}`, {
          returns: checker.typeToString(awaited, undefined, ts.TypeFormatFlags.NoTruncation),
          idInputs,
        });
      }
    }
  }
  return out;
}

/** Every route handler (any HTTP method) of the given controllers. */
export function routeHandlers(controllers: ControllerClass[]): RouteHandler[] {
  const out: RouteHandler[] = [];
  for (const controller of controllers) {
    const base = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '');
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      if (name === 'constructor') continue;
      const handler = (controller.prototype as Record<string, unknown>)[name];
      if (typeof handler !== 'function') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (method === undefined) continue;
      const path = String(Reflect.getMetadata(PATH_METADATA, handler) ?? '');
      const url = [base, path].filter((p) => p && p !== '/').join('/');
      out.push({
        method,
        path: `/${url}`,
        name,
        route: `${RequestMethod[method]} /${url} (${controller.name}.${name})`,
        controller,
        handler,
      });
    }
  }
  return out;
}
