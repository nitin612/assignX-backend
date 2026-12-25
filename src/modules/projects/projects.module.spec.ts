import { MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ProjectAccessService } from './project-access.service';
import { ProjectDetailsController } from './project-details.controller';
import { ProjectsModule } from './projects.module';

const meta = (key: string) => Reflect.getMetadata(key, ProjectsModule) as { name: string }[];

describe('ProjectsModule', () => {
  it('registers every controller and service of the feature', () => {
    expect(
      meta(MODULE_METADATA.CONTROLLERS)
        .map((c) => c.name)
        .sort(),
    ).toEqual([
      'ProjectCancelController',
      'ProjectCreateController',
      'ProjectDetailsController',
      'ProjectEditController',
      'ProjectFilesController',
      'ProjectsListController',
    ]);
    expect(
      meta(MODULE_METADATA.PROVIDERS)
        .map((c) => c.name)
        .sort(),
    ).toEqual([
      'ProjectAccessService',
      'ProjectCancelService',
      'ProjectCreateService',
      'ProjectDetailsService',
      'ProjectEditService',
      'ProjectFilesService',
      'ProjectStorageService',
      'ProjectsListService',
      'UploadCleanupService',
    ]);
    expect(meta(MODULE_METADATA.EXPORTS)).toEqual([ProjectAccessService]);
  });

  it('puts the :idOrCode controller last, so a fixed path of another controller wins', () => {
    const controllers = meta(MODULE_METADATA.CONTROLLERS);
    expect(controllers[controllers.length - 1]).toBe(ProjectDetailsController);
    for (const c of controllers) expect(Reflect.getMetadata(PATH_METADATA, c)).toBe('projects');
  });
});
