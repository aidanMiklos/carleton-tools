# Copied from https://github.com/va9id/carleton-scheduler/blob/main/WebScraping/functions/parser/lambda_function.py
from typing import List, Tuple
from typing import Union
from bs4 import BeautifulSoup
from datetime import datetime
import logging

TERM_START_MONTHS = ["May", "Sep", "Jan"]
EARLY_TERM_END_MONTHS = ["Jun", "Oct", "Feb"]

logger = logging.getLogger(__name__)

def is_lecture_section(section_id) -> bool:
    '''
    Checks if section is a lecture.

    Parameters:
    section_id: The string section id.

    Returns:
    bool: True if lecture section (otherwise lab section).
    '''
    return len(section_id) == 1


def has_keyword_in_text(keyword: Union[str, List[str]], text: str) -> bool:
    '''
    Checks whether a keyword is a text.

    Parameters:
    keyword: The string keyword to check for.
    text: The string text to look for the keyword in.

    Returns:
    bool: True if keyword present otherwise False.
    '''
    if type(keyword) == list:
        for word in keyword:
            if word in text:
                return True

        return False

    return keyword in text


def get_prerequisite(course_description: str) -> str:
    """Extract prerequisites from course description"""
    if "Prerequisite" in course_description:
        return course_description.split("Prerequisite(s):")[-1].split(".")[0].strip()
    return ""


def get_section_type(section_info: str) -> str:
    '''
    Gets the section type of a Lecture or Lab section.

    Parameters:
    section_info: The string section information containing type.

    Returns:
    str: 'In person' or 'Online' (depending on type).
    '''
    if not section_info: # Handle empty or None section_info
        return "Online" # Default to Online if no info provided, or choose another default like "Unknown"

    # Convert section_info to uppercase for case-insensitive comparison
    section_info_upper = section_info.upper()

    # Check for variations of in-person indication
    if "IN-PERSON" in section_info_upper or "IN PERSON" in section_info_upper:
        return "In person"
    
    # Fallback, if no explicit in-person found, assume online or other type
    # Could add more checks here for other types if needed e.g. "HYBRID"
    return "Online"


def get_instructor(td_list: List[BeautifulSoup], index: int) -> str:
    """
    Gets the instructor of a Lecture or Lab section.
    Handles cases where instructor information might be missing or in a different format.
    """
    try:
        # First try to find instructor in the expected column
        if len(td_list) > index:
            instructor = td_list[index].text.strip()
            if instructor:
                return instructor.split(" (Primary)")[0]
        
        # If that fails, try to find instructor in any column that contains "(Primary)"
        for td in td_list:
            text = td.text.strip()
            if "(Primary)" in text:
                return text.split(" (Primary)")[0]
            
        # If still no instructor found, try to find any non-empty cell that looks like a name
        for td in td_list:
            text = td.text.strip()
            # Skip cells that are clearly not instructor names
            if text and not any(skip in text.lower() for skip in ["am", "pm", "mon", "tue", "wed", "thu", "fri", "sat", "sun", "tba"]):
                return text

    except Exception as e:
        logger.error(f"Error parsing instructor: {str(e)}")
    
    return "TBA"  # Return TBA if no instructor found or error occurs


def get_meeting_date_list(rows: List[BeautifulSoup]) -> List[dict]:
    """Gets the list of meeting dates from the rows of the meeting dates table"""
    meeting_dates = []
    
    for row in rows:
        cells = row.find_all("td")
        if len(cells) >= 3:  # Need at least date, days, and time cells
            days = cells[1].text.strip()
            times = cells[2].text.strip()
            
            if days and times:
                for day in days.split():
                    time_parts = times.split(" - ")
                    if len(time_parts) == 2:
                        meeting_dates.append({
                            "DayOfWeek": day,
                            "StartTime": time_parts[0],
                            "EndTime": time_parts[1]
                        })
    
    return meeting_dates


def get_associated_sections(also_register_str: str) -> List[List[str]]:
    """Gets the list of associated sections based on the also_register_str"""
    also_register_sections = []
    
    if not also_register_str:
        return also_register_sections

    for string in also_register_str.split("and"):
        split_or_list = string.split("or")
        sections_list = [split_or_list[i].strip().split(" ")[-1] for i in range(len(split_or_list))]
        also_register_sections.append(sections_list)

    return also_register_sections


def get_term_duration_str(term_date: str) -> str:
    '''
    Gets the term duration_str based on the term_date.

    Parameters:
    term_date: The term date string of the section.

    Returns:
    str: Term duration string of the section.
    '''

    if has_keyword_in_text(TERM_START_MONTHS, term_date):

        if has_keyword_in_text(EARLY_TERM_END_MONTHS, term_date):
            return "Early Term"
        
        return "Full Term"
    
    return "Late Term"


def get_lab_week_schedule(section_id: str) -> str:
    """Determine if lab runs every week or alternating weeks"""
    if not section_id or not isinstance(section_id, str):
        return "Every Week" # Default if section_id is invalid

    last_char = section_id[-1].upper() # Ensure case-insensitivity

    if last_char == "O":
        return "Odd Week"
    elif last_char == "E":
        return "Even Week"
    else:
        return "Every Week"

    
def get_formatted_term_dates(term_date: str) -> Tuple[str, str]:
    '''
    Gets the formatted start and end dates.

    Parameters:
    term_date: The term date string of the section.

    Returns:
    Tuple(str, str): A tuple of the start and end dates.
    '''
    # Check if the term date string is not empty
    if term_date:
        parsed_format = "%b %d, %Y"
        formatted_format = "%Y-%m-%d"

        date_list = term_date.split(" to ")
        parsed_start_date = datetime.strptime(date_list[0], parsed_format)
        parsed_end_date = datetime.strptime(date_list[-1], parsed_format)

        formatted_start_date = parsed_start_date.strftime(formatted_format)
        formatted_end_date = parsed_end_date.strftime(formatted_format)

        return formatted_start_date, formatted_end_date

    return "", ""
