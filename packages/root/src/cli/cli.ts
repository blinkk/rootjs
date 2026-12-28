import {Command, InvalidArgumentError, Option} from 'commander';
import {bgGreen, black} from 'kleur/colors';
import type {BuildOptions} from './build.js';
import {registerSecretsCommands} from './secrets.js';

type BuildModule = typeof import('./build.js');
type CodegenModule = typeof import('./codegen.js');
type CreatePackageModule = typeof import('./create-package.js');
type DevModule = typeof import('./dev.js');
type GaeDeployModule = typeof import('./gae-deploy.js');
type PreviewModule = typeof import('./preview.js');
type StartModule = typeof import('./start.js');
type StartupModule = typeof import('./startup.js');

async function build(...args: Parameters<BuildModule['build']>) {
  const mod = await import('./build.js');
  return mod.build(...args);
}

async function codegen(...args: Parameters<CodegenModule['codegen']>) {
  const mod = await import('./codegen.js');
  return mod.codegen(...args);
}

async function createPackage(
  ...args: Parameters<CreatePackageModule['createPackage']>
) {
  const mod = await import('./create-package.js');
  return mod.createPackage(...args);
}

async function dev(...args: Parameters<DevModule['dev']>) {
  const mod = await import('./dev.js');
  return mod.dev(...args);
}

async function createDevServer(
  ...args: Parameters<DevModule['createDevServer']>
) {
  const mod = await import('./dev.js');
  return mod.createDevServer(...args);
}

async function gaeDeploy(...args: Parameters<GaeDeployModule['gaeDeploy']>) {
  const mod = await import('./gae-deploy.js');
  return mod.gaeDeploy(...args);
}

async function preview(...args: Parameters<PreviewModule['preview']>) {
  const mod = await import('./preview.js');
  return mod.preview(...args);
}

async function createPreviewServer(
  ...args: Parameters<PreviewModule['createPreviewServer']>
) {
  const mod = await import('./preview.js');
  return mod.createPreviewServer(...args);
}

async function start(...args: Parameters<StartModule['start']>) {
  const mod = await import('./start.js');
  return mod.start(...args);
}

async function createProdServer(
  ...args: Parameters<StartModule['createProdServer']>
) {
  const mod = await import('./start.js');
  return mod.createProdServer(...args);
}

async function startup(...args: Parameters<StartupModule['startup']>) {
  const mod = await import('./startup.js');
  return mod.startup(...args);
}

class CliRunner {
  private name: string;
  private version: string;

  constructor(name: string, version: string) {
    this.name = name;
    this.version = version;
  }

  async run(argv: string[]) {
    const program = new Command('root');
    program.version(this.version);
    program.option('-q, --quiet', 'quiet');
    program.hook('preAction', (cmd, actionCmd) => {
      if (!cmd.opts().quiet && !actionCmd.opts().json) {
        console.log(
          `🥕 ${bgGreen(black(` ${this.name} `))} v${this.version}\n`
        );
      }
    });
    program
      .command('build [path]')
      .description('generates a static build')
      .option('--ssr-only', 'produce a ssr-only build')
      .option(
        '--mode <mode>',
        'see: https://vitejs.dev/guide/env-and-mode.html#modes',
        'production'
      )
      .option(
        '-c, --concurrency <num>',
        'number of files to build concurrently',
        '10'
      )
      .option(
        '--threads [num]',
        'renders pages using worker threads; pass a number for exactly N workers, or omit the value (or pass "auto") to pick based on cpu cores and page count'
      )
      .option(
        '--filter <urlPathRegex>',
        'builds the url paths that match the given regex, e.g. "/products/.*"',
        ''
      )
      .addOption(
        new Option(
          '--log <mode>',
          'build log output: "progress" (default) shows a progress indicator and a final summary, "verbose" prints one line per output file, "quiet" prints only the final summary'
        ).choices(['progress', 'verbose', 'quiet'])
      )
      .action((rootProjectDir, _options, cmd) =>
        build(rootProjectDir, {
          ...cmd.optsWithGlobals(),
          version: this.version,
        })
      );
    program
      .command('codegen [type] [name]')
      .description('generates boilerplate code')
      .option('--out <outdir>', 'output dir')
      .action(codegen);
    program
      .command('create-package [path]')
      .alias('package')
      .description(
        'creates a standalone npm package for deployment to various hosting services'
      )
      .option('--target <target>', 'hosting target, i.e. appengine or firebase')
      .option('--out <outdir>', 'output dir')
      .option('--mode <mode>', 'deployment mode, i.e. production or preview')
      .option(
        '--app-yaml <path>',
        'for appengine targets, path to app.yaml (defaults to "app.yaml")'
      )
      .action((rootPackageDir, options) => {
        options.version = this.version;
        createPackage(rootPackageDir, options);
      });
    program
      .command('dev [path]')
      .description('starts the server in development mode')
      .option(
        '--host <host>',
        'network address the server should listen on, e.g. 127.0.0.1'
      )
      .action((rootProjectDir, _options, cmd) =>
        dev(rootProjectDir, {
          ...cmd.optsWithGlobals(),
          version: this.version,
        })
      );
    program
      .command('gae-deploy <appdir>')
      .description(
        'appengine deploy utility that can optionally run healthchecks before diverting traffic to the new version and clean up old versions'
      )
      .option('--project <project>', 'GCP project id')
      .option('--prefix <prefix>', 'prefix to append the version')
      .option(
        '--promote',
        'whether to promote the version (if healthchecks pass)'
      )
      .option(
        '--healthcheck-url <url>',
        'healthcheck url path (e.g. "/healthcheck") which should return a 200 status with the text "OK"'
      )
      .option(
        '--max-versions <num>',
        'the max number of versions to keep',
        numberFlag
      )
      .action(gaeDeploy);
    program
      .command('preview [path]')
      .description('starts the server in preview mode')
      .option(
        '--host <host>',
        'network address the server should listen on, e.g. 127.0.0.1'
      )
      .action((rootProjectDir, _options, cmd) =>
        preview(rootProjectDir, {
          ...cmd.optsWithGlobals(),
          version: this.version,
        })
      );
    program
      .command('start [path]')
      .description('starts the server in production mode')
      .option(
        '--host <host>',
        'network address the server should listen on, e.g. 127.0.0.1'
      )
      .action((rootProjectDir, _options, cmd) =>
        start(rootProjectDir, {
          ...cmd.optsWithGlobals(),
          version: this.version,
        })
      );
    program
      .command('startup [path]')
      .description(
        'runs registered startup checks and tasks (dry-run by default; pass --apply to execute pending tasks)'
      )
      .option(
        '--apply',
        'execute pending mutating tasks (passive checks remain read-only)'
      )
      .option(
        '--strict',
        'exit non-zero if any check or task reports a warning'
      )
      .option('--only <ids>', 'comma-separated list of task ids to run')
      .option('--force', 'bypass local throttle and version caches')
      .option('--json', 'output results as JSON')
      .action(async (rootProjectDir, _options, cmd) => {
        await startup(rootProjectDir, {
          ...cmd.optsWithGlobals(),
          version: this.version,
        });
      });
    registerSecretsCommands(program);
    await program.parseAsync(argv);
  }
}

function numberFlag(value: string) {
  const num = parseInt(value);
  if (isNaN(num)) {
    throw new InvalidArgumentError(`not a number: ${value}`);
  }
  return num;
}

export {
  CliRunner,
  build,
  createPackage,
  dev,
  createDevServer,
  preview,
  createPreviewServer,
  start,
  createProdServer,
  startup,
};
export type {BuildOptions};
