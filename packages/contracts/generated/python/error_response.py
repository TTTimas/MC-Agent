from typing import Dict, Any, TypeVar, Callable, Type, cast


T = TypeVar("T")


def from_str(x: Any) -> str:
    assert isinstance(x, str)
    return x


def from_dict(f: Callable[[Any], T], x: Any) -> Dict[str, T]:
    assert isinstance(x, dict)
    return { k: f(v) for (k, v) in x.items() }


def from_bool(x: Any) -> bool:
    assert isinstance(x, bool)
    return x


def to_class(c: Type[T], x: Any) -> dict:
    assert isinstance(x, c)
    return cast(Any, x).to_dict()


class Error:
    code: str
    correlation_id: str
    details: Dict[str, Any]
    message: str
    retryable: bool

    def __init__(self, code: str, correlation_id: str, details: Dict[str, Any], message: str, retryable: bool) -> None:
        self.code = code
        self.correlation_id = correlation_id
        self.details = details
        self.message = message
        self.retryable = retryable

    @staticmethod
    def from_dict(obj: Any) -> 'Error':
        assert isinstance(obj, dict)
        code = from_str(obj.get("code"))
        correlation_id = from_str(obj.get("correlation_id"))
        details = from_dict(lambda x: x, obj.get("details"))
        message = from_str(obj.get("message"))
        retryable = from_bool(obj.get("retryable"))
        return Error(code, correlation_id, details, message, retryable)

    def to_dict(self) -> dict:
        result: dict = {}
        result["code"] = from_str(self.code)
        result["correlation_id"] = from_str(self.correlation_id)
        result["details"] = from_dict(lambda x: x, self.details)
        result["message"] = from_str(self.message)
        result["retryable"] = from_bool(self.retryable)
        return result


class ErrorResponse:
    error: Error

    def __init__(self, error: Error) -> None:
        self.error = error

    @staticmethod
    def from_dict(obj: Any) -> 'ErrorResponse':
        assert isinstance(obj, dict)
        error = Error.from_dict(obj.get("error"))
        return ErrorResponse(error)

    def to_dict(self) -> dict:
        result: dict = {}
        result["error"] = to_class(Error, self.error)
        return result


def error_response_from_dict(s: Any) -> ErrorResponse:
    return ErrorResponse.from_dict(s)


def error_response_to_dict(x: ErrorResponse) -> Any:
    return to_class(ErrorResponse, x)
