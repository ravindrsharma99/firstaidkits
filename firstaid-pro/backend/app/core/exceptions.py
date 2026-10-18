from fastapi import HTTPException, status


class AppException(HTTPException):
    """Base application exception with a machine-readable code."""

    def __init__(self, status_code: int, detail: str, code: str = "error"):
        super().__init__(status_code=status_code, detail=detail)
        self.code = code


class NotFound(AppException):
    def __init__(self, detail: str = "Resource not found"):
        super().__init__(status.HTTP_404_NOT_FOUND, detail, "not_found")


class Unauthorized(AppException):
    def __init__(self, detail: str = "Not authenticated"):
        super().__init__(status.HTTP_401_UNAUTHORIZED, detail, "unauthorized")


class Forbidden(AppException):
    def __init__(self, detail: str = "Not enough permissions"):
        super().__init__(status.HTTP_403_FORBIDDEN, detail, "forbidden")


class BadRequest(AppException):
    def __init__(self, detail: str = "Bad request"):
        super().__init__(status.HTTP_400_BAD_REQUEST, detail, "bad_request")


class Conflict(AppException):
    def __init__(self, detail: str = "Conflict"):
        super().__init__(status.HTTP_409_CONFLICT, detail, "conflict")


class Unprocessable(AppException):
    def __init__(self, detail: str = "Unprocessable"):
        super().__init__(status.HTTP_422_UNPROCESSABLE_ENTITY, detail, "unprocessable")
