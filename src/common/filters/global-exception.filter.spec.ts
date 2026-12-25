import { ArgumentsHost, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { GlobalExceptionFilter } from './global-exception.filter';

describe('GlobalExceptionFilter', () => {
  let filter: GlobalExceptionFilter;
  let mockResponse: {
    status: jest.Mock;
    json: jest.Mock;
  };
  let mockRequest: {
    url: string;
    headers: Record<string, string>;
  };
  let mockHost: ArgumentsHost;

  beforeEach(() => {
    filter = new GlobalExceptionFilter();

    mockResponse = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };

    mockRequest = {
      url: '/api/v1/test',
      headers: { 'x-request-id': 'test-request-id' },
    };

    mockHost = {
      switchToHttp: () => ({
        getResponse: () => mockResponse,
        getRequest: () => mockRequest,
      }),
    } as unknown as ArgumentsHost;
  });

  it('should handle HttpException', () => {
    const exception = new HttpException('Not found', HttpStatus.NOT_FOUND);

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 404,
        message: 'Not found',
        path: '/api/v1/test',
        requestId: 'test-request-id',
      }),
    );
  });

  it('should handle HttpException with object response (validation errors)', () => {
    const exception = new HttpException(
      {
        statusCode: 400,
        message: ['field must not be empty', 'field2 is required'],
        error: 'Bad Request',
      },
      HttpStatus.BAD_REQUEST,
    );

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 400,
        message: 'field must not be empty; field2 is required',
      }),
    );
  });

  it('should handle unknown errors without exposing internals', () => {
    const exception = new Error('Internal database deadlock');

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 500,
        message: 'An unexpected error occurred',
        error: 'INTERNAL_SERVER_ERROR',
      }),
    );
    // Must NOT expose the actual error message
    const jsonArg = mockResponse.json.mock.calls[0][0];
    expect(jsonArg.message).not.toContain('deadlock');
  });

  it('should include requestId when present', () => {
    const exception = new HttpException('Test', HttpStatus.BAD_REQUEST);

    filter.catch(exception, mockHost);

    const jsonArg = mockResponse.json.mock.calls[0][0];
    expect(jsonArg.requestId).toBe('test-request-id');
  });

  it('should include timestamp in ISO format', () => {
    const exception = new HttpException('Test', HttpStatus.BAD_REQUEST);

    filter.catch(exception, mockHost);

    const jsonArg = mockResponse.json.mock.calls[0][0];
    expect(jsonArg.timestamp).toBeDefined();
    expect(() => new Date(jsonArg.timestamp)).not.toThrow();
  });
  it('passes per-field errors through, keeping only field and reason', () => {
    const exception = new HttpException(
      {
        message: 'Some fields are not valid',
        errors: [
          { field: 'description', reason: 'must be text', extra: 'dropped' },
          { field: 42, reason: 'not a string field' },
          'junk',
        ],
      },
      HttpStatus.BAD_REQUEST,
    );

    filter.catch(exception, mockHost);

    const jsonArg = mockResponse.json.mock.calls[0][0];
    expect(jsonArg).toMatchObject({ statusCode: 400, message: 'Some fields are not valid' });
    expect(jsonArg.errors).toEqual([{ field: 'description', reason: 'must be text' }]);
  });

  it('hides the search text in the logged path of an unexpected error (AD-12, spec 9.4)', () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    mockRequest.url = '/api/v1/projects?q=bakery&page=2';

    filter.catch(new Error('boom'), mockHost);

    expect(error.mock.calls[0][0]).toMatchObject({ path: '/api/v1/projects?q=***&page=2' });
    expect(JSON.stringify(error.mock.calls)).not.toContain('bakery');
    error.mockRestore();
  });

  it('adds no errors key when the exception has none', () => {
    filter.catch(new HttpException('Not found', HttpStatus.NOT_FOUND), mockHost);
    expect(mockResponse.json.mock.calls[0][0]).not.toHaveProperty('errors');
  });
});
